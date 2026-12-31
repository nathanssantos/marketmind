import { calculatePnl } from '@marketmind/utils';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { LISTED_ROWS } from '../../constants/listed-rows';
import type { DatabaseType } from '../../db/client';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-futures-client';
import { walletQueries } from '../../services/database/walletQueries';
import { isNotAnEntryBeingSent } from '../../services/trading/intended-entry';
import { closeExecutionAndBroadcast } from '../../services/wallets/wallet-broadcast';
import { protectedProcedure, router } from '../../trpc';
import { badRequest, notFound } from '../../utils/trpc-errors';
import { log, signedPercent } from './log';

const readOwnExecution = async (db: DatabaseType, { id, userId }: Pick<TradeExecution, 'id' | 'userId'>): Promise<TradeExecution> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.userId, userId)))
    .limit(1);
  if (execution) return execution;

  log('✗ Execution not found', { executionId: id });
  throw notFound('Execution');
};

export const autoTradingExecutionsRouter = router({
  cancelExecution: protectedProcedure
    .input(
      z.object({
        executionId: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      log('✗ cancelExecution called', { executionId: input.executionId });

      const execution = await readOwnExecution(ctx.db, { id: input.executionId, userId: ctx.user.id });
      const wallet = await walletQueries.getByIdAndUser(execution.walletId, ctx.user.id);
      if (!isPaperWallet(wallet)) {
        log('! Cannot cancel - wallet trades on an exchange', { executionId: input.executionId, walletType: wallet.walletType });
        throw badRequest('This only marks the trade as cancelled in the app and sends no order to the exchange. Close the position instead.');
      }

      if (execution.status !== 'open') {
        log('! Cannot cancel - execution not open', { executionId: input.executionId, status: execution.status });
        throw badRequest('Can only cancel open executions');
      }

      await ctx.db
        .update(tradeExecutions)
        .set({
          status: 'cancelled',
          closedAt: new Date(),
          updatedAt: new Date(),
          stopLossAlgoId: null,
          stopLossOrderId: null,
          takeProfitAlgoId: null,
          takeProfitOrderId: null,
          entryOrderId: null,
        })
        .where(eq(tradeExecutions.id, input.executionId));

      log('✓ Execution cancelled', {
        executionId: input.executionId,
        setupType: execution.setupType,
        symbol: execution.symbol,
      });

      return { success: true };
    }),

  getActiveExecutions: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
      })
    )
    .query(async ({ input, ctx }) => {
      const executions = await ctx.db
        .select()
        .from(tradeExecutions)
        .where(
          and(
            eq(tradeExecutions.walletId, input.walletId),
            eq(tradeExecutions.userId, ctx.user.id),
            inArray(tradeExecutions.status, ['open', 'pending'])
          )
        )
        .orderBy(desc(tradeExecutions.openedAt));

      return executions;
    }),

  getExecutionHistory: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        status: z.enum(['open', 'closed', 'cancelled']).optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        limit: z.number().min(1).max(100).default(LISTED_ROWS.DEFAULT),
      })
    )
    .query(async ({ input, ctx }) => {
      const whereConditions = [
        eq(tradeExecutions.walletId, input.walletId),
        eq(tradeExecutions.userId, ctx.user.id),
        isNotAnEntryBeingSent,
      ];

      if (input.status) {
        whereConditions.push(eq(tradeExecutions.status, input.status));
      }

      if (input.startDate) {
        whereConditions.push(gte(tradeExecutions.openedAt, new Date(input.startDate)));
      }

      if (input.endDate) {
        whereConditions.push(
          sql`${tradeExecutions.openedAt} <= ${new Date(input.endDate)}`
        );
      }

      const executions = await ctx.db
        .select()
        .from(tradeExecutions)
        .where(and(...whereConditions))
        .orderBy(desc(tradeExecutions.openedAt))
        .limit(input.limit);

      return executions;
    }),

  closeExecution: protectedProcedure
    .input(
      z.object({
        executionId: z.string(),
        exitPrice: z.string(),
        exitOrderId: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      log('> closeExecution called', { executionId: input.executionId, exitPrice: input.exitPrice });

      const execution = await readOwnExecution(ctx.db, { id: input.executionId, userId: ctx.user.id });
      const wallet = await walletQueries.getByIdAndUser(execution.walletId, ctx.user.id);
      if (!isPaperWallet(wallet)) {
        log('! Cannot close - wallet trades on an exchange', { executionId: input.executionId, walletType: wallet.walletType });
        throw badRequest('This only marks the trade as closed in the app and sends no order to the exchange. Close the position instead.');
      }

      if (execution.status !== 'open') {
        log('! Cannot close - execution not open', { executionId: input.executionId, status: execution.status });
        throw badRequest('Execution is not open');
      }

      const entryPrice = parseFloat(execution.entryPrice);
      const exitPrice = parseFloat(input.exitPrice);
      const qty = parseFloat(execution.quantity);
      const marketType = execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT';
      const leverage = execution.leverage ?? 1;

      const { grossPnl, totalFees, netPnl, pnlPercent } = calculatePnl({
        entryPrice,
        exitPrice,
        quantity: qty,
        side: execution.side,
        marketType,
        leverage,
        accumulatedFunding: parseFloat(execution.accumulatedFunding ?? '0'),
      });

      await closeExecutionAndBroadcast(execution, {
        exitPrice,
        exitReason: 'MANUAL',
        exitSource: 'MANUAL',
        pnl: netPnl + parseFloat(execution.partialClosePnl ?? '0'),
        pnlPercent,
        fees: totalFees,
        exitOrderId: input.exitOrderId,
      });

      const isWin = netPnl > 0;
      log(`${isWin ? '✓ WIN' : '✗ LOSS'} Execution closed`, {
        executionId: input.executionId,
        setupType: execution.setupType,
        symbol: execution.symbol,
        side: execution.side,
        entryPrice: entryPrice.toFixed(2),
        exitPrice: exitPrice.toFixed(2),
        grossPnl: grossPnl.toFixed(2),
        fees: totalFees.toFixed(4),
        netPnl: netPnl.toFixed(2),
        pnlPercent: signedPercent(pnlPercent),
      });

      return {
        pnl: netPnl.toString(),
        pnlPercent: pnlPercent.toFixed(2),
      };
    }),
});
