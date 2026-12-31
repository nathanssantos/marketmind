import { calculatePnl } from '@marketmind/utils';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { LISTED_ROWS } from '../../constants/listed-rows';
import { positions, wallets } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-client';
import { walletQueries } from '../../services/database/walletQueries';
import { logger } from '../../logging/logger';
import { isLiveBinanceFuturesWallet, refreshLiveBinanceFuturesWalletBalance } from '../../services/wallets/wallet-snapshot';
import { protectedProcedure, router } from '../../trpc';
import { badRequest, notFound } from '../../utils/trpc-errors';
import { assertFuturesWallet, assertNotLiveSpot, assertSideAllowedOnMarket } from '../../utils/trading-validation';
import { generateEntityId } from '../../utils/id';
import { rewardToRiskOrRefuse } from '../../services/trading/entry-levels-by-hand';
import { sendExitOrder, simulateExit } from './position-exit';

export const positionsRouter = router({
  getPositions: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        status: z.enum(['open', 'closed']).optional(),
        limit: z.number().min(1).max(100).default(LISTED_ROWS.DEFAULT),
      })
    )
    .query(async ({ input, ctx }) => {
      const whereConditions = [
        eq(positions.userId, ctx.user.id),
        eq(positions.walletId, input.walletId),
      ];

      if (input.status) {
        whereConditions.push(eq(positions.status, input.status));
      }

      const userPositions = await ctx.db
        .select()
        .from(positions)
        .where(and(...whereConditions))
        .orderBy(desc(positions.createdAt))
        .limit(input.limit);

      return userPositions;
    }),

  createPosition: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        side: z.enum(['LONG', 'SHORT']),
        entryPrice: z.string(),
        entryQty: z.string(),
        stopLoss: z.string().optional(),
        takeProfit: z.string().optional(),
        setupId: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      assertSideAllowedOnMarket(wallet.marketType, input.side);

      const riskRewardRatio = rewardToRiskOrRefuse(input);
      if (riskRewardRatio) {
        logger.info({ symbol: input.symbol, side: input.side, riskRewardRatio }, '✓ Risk/Reward ratio validated for manual position');
      }

      const positionId = generateEntityId();

      await ctx.db.insert(positions).values({
        id: positionId,
        userId: ctx.user.id,
        walletId: input.walletId,
        symbol: input.symbol,
        side: input.side,
        entryPrice: input.entryPrice,
        entryQty: input.entryQty,
        currentPrice: input.entryPrice,
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        setupId: input.setupId,
        marketType: wallet.marketType ?? 'FUTURES',
        status: 'open',
      });

      return { id: positionId };
    }),

  closePosition: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        walletId: z.string().optional(),
        exitPrice: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [position] = await ctx.db
        .select()
        .from(positions)
        .where(and(
          eq(positions.id, input.id),
          eq(positions.userId, ctx.user.id),
          input.walletId === undefined ? undefined : eq(positions.walletId, input.walletId),
        ))
        .limit(1);

      if (!position) throw notFound('Position');

      if (position.status !== 'open') throw badRequest('Position is not open');

      const wallet = await walletQueries.getById(position.walletId);
      assertNotLiveSpot(wallet, wallet.marketType);
      if (!isPaperWallet(wallet) && position.marketType === 'FUTURES') assertFuturesWallet(wallet);

      const isFutures = position.marketType === 'FUTURES';
      const leverage = position.leverage ?? 1;
      const { exitPrice, exitOrderId } = isPaperWallet(wallet)
        ? simulateExit({ wallet, position }, input.exitPrice)
        : await sendExitOrder({ wallet, position }, input.exitPrice);

      const marketType = isFutures ? 'FUTURES' : 'SPOT';
      const { grossPnl, totalFees, netPnl, pnlPercent } = calculatePnl({
        entryPrice: parseFloat(position.entryPrice),
        exitPrice,
        quantity: parseFloat(position.entryQty),
        side: position.side,
        marketType,
        leverage,
      });

      const currentBalance = parseFloat(wallet.currentBalance ?? '0');
      const newBalance = currentBalance + netPnl;
      const exchangeReportsBalance = isLiveBinanceFuturesWallet(wallet);

      await ctx.db.transaction(async (tx) => {
        await tx
          .update(positions)
          .set({
            status: 'closed',
            currentPrice: exitPrice.toString(),
            pnl: netPnl.toString(),
            pnlPercent: pnlPercent.toString(),
            closedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(positions.id, input.id));

        if (exchangeReportsBalance) return;

        await tx
          .update(wallets)
          .set({
            currentBalance: newBalance.toString(),
            updatedAt: new Date(),
          })
          .where(eq(wallets.id, wallet.id));
      });

      if (exchangeReportsBalance) await refreshLiveBinanceFuturesWalletBalance({ db: ctx.db }, wallet);

      return {
        pnl: netPnl.toString(),
        grossPnl: grossPnl.toString(),
        fees: totalFees.toString(),
        pnlPercent: pnlPercent.toFixed(2),
        exitOrderId,
        exitPrice: exitPrice.toString(),
        leverage: isFutures ? leverage : undefined,
        marketType: position.marketType,
      };
    }),
});
