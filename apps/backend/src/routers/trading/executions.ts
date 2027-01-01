import { and, desc, eq, ilike } from 'drizzle-orm';
import { z } from 'zod';
import { LISTED_ROWS } from '../../constants/listed-rows';
import { tradeExecutions } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-client';
import { walletQueries } from '../../services/database/walletQueries';
import { listOpenExecutions } from '../../services/executions/open-executions';
import { closeAfterAShortWait, takeTurn, withWriteLock } from '../../services/executions/write-op-mutex';
import { entryAlreadyTriggered } from '../../services/trading/cancel-live-conditional-entry';
import { confirmOrderOfMovedEntry } from '../../services/trading/confirm-entry-in-doubt';
import { isNotAnEntryBeingSent } from '../../services/trading/intended-entry';
import { isLiveBinanceFuturesWallet, isLiveBinanceSpotWallet } from '../../services/wallets/wallet-snapshot';
import { protectedProcedure, router } from '../../trpc';
import { assertNotLiveSpot } from '../../utils/trading-validation';
import { badRequest } from '../../utils/trpc-errors';
import { cancelPendingEntry } from './close-execution/cancel-pending-entry';
import { closeOpenExecution } from './close-execution/close-open-execution';
import {
  cancelOrdersOfPendingExecution,
  cancelRowStillHoldingItsOrder,
  isSettledByItsOrder,
  NOT_OPEN_NOR_PENDING,
  readTradeExecution,
} from './close-execution/pending-execution';

export const executionsRouter = router({
  getTradeExecutions: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string().optional(),
        search: z.string().optional(),
        status: z.enum(['pending', 'open', 'closed', 'cancelled']).optional(),
        limit: z.number().min(1).max(LISTED_ROWS.MAX).default(LISTED_ROWS.DEFAULT),
        offset: z.number().min(0).default(0),
      })
    )
    .query(async ({ input, ctx }) => {
      const whereConditions = [
        eq(tradeExecutions.userId, ctx.user.id),
        eq(tradeExecutions.walletId, input.walletId),
        isNotAnEntryBeingSent,
      ];

      if (input.symbol) whereConditions.push(eq(tradeExecutions.symbol, input.symbol));
      if (input.search) whereConditions.push(ilike(tradeExecutions.symbol, `%${input.search}%`));
      if (input.status) whereConditions.push(eq(tradeExecutions.status, input.status));

      const executions = await ctx.db
        .select()
        .from(tradeExecutions)
        .where(and(...whereConditions))
        .orderBy(desc(tradeExecutions.openedAt))
        .limit(input.limit)
        .offset(input.offset);

      return executions;
    }),

  closeTradeExecution: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        exitPrice: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const turn = takeTurn();
      const requested = await readTradeExecution({ id: input.id, userId: ctx.user.id });

      const { walletId, symbol, status, marketType } = requested;
      const canOnlyReduceThePosition = status === 'open' && marketType === 'FUTURES' && isLiveBinanceFuturesWallet(await walletQueries.getById(walletId));
      const runInTurn = <T>(run: () => Promise<T>): Promise<T> => (canOnlyReduceThePosition
        ? closeAfterAShortWait({ walletId, symbol, turn, run })
        : withWriteLock(walletId, symbol, run));

      return runInTurn(async () => {
        await confirmOrderOfMovedEntry(requested);
        const execution = await readTradeExecution({ id: input.id, userId: ctx.user.id });
        if (status === 'pending' && execution.status === 'open') throw entryAlreadyTriggered();
        if (execution.status !== 'open' && execution.status !== 'pending') throw badRequest(NOT_OPEN_NOR_PENDING);

        const wallet = await walletQueries.getById(execution.walletId);
        const request = { db: ctx.db, userId: ctx.user.id, wallet, execution };
        if (execution.status === 'pending') return cancelPendingEntry(request);

        if (!isLiveBinanceSpotWallet(wallet)) assertNotLiveSpot(wallet, execution.marketType);
        return closeOpenExecution(request, input.exitPrice);
      });
    }),

  cancelTradeExecution: protectedProcedure
    .input(
      z.object({
        id: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const requested = await readTradeExecution({ id: input.id, userId: ctx.user.id });

      return withWriteLock(requested.walletId, requested.symbol, async () => {
        await confirmOrderOfMovedEntry(requested);
        const execution = await readTradeExecution({ id: input.id, userId: ctx.user.id });
        const { walletId, status } = execution;
        const wallet = await walletQueries.findById(walletId);

        if (wallet && !isPaperWallet(wallet)) {
          if (status === 'open') throw entryAlreadyTriggered();
          if (status !== 'pending') throw badRequest(NOT_OPEN_NOR_PENDING);
          await cancelOrdersOfPendingExecution(execution, wallet);
        }

        const isSettled = wallet && await isSettledByItsOrder(execution, wallet);
        if (!isSettled) await cancelRowStillHoldingItsOrder(execution);

        return { success: true, walletId, openExecutions: await listOpenExecutions(ctx.db, { walletId, userId: ctx.user.id }) };
      });
    }),
});
