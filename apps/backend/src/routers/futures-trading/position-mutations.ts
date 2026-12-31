import { calculateLiquidationPrice } from '@marketmind/types';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { LEVERAGE_LIMITS } from '../../constants/leverage';
import { positions, type Wallet } from '../../db/schema';
import { logger } from '../../logging/logger';
import { mapBinanceErrorToTRPC } from '../../services/binance/binance-error-handler';
import { isPaperWallet } from '../../services/binance/binance-futures-client';
import { walletQueries } from '../../services/database/walletQueries';
import { takeTurn } from '../../services/executions/write-op-mutex';
import { rewardToRiskOrRefuse } from '../../services/trading/entry-levels-by-hand';
import { protectedProcedure, router } from '../../trpc';
import { generateEntityId } from '../../utils/id';
import { assertFuturesWallet, assertNotLiveSpot } from '../../utils/trading-validation';
import { badRequest } from '../../utils/trpc-errors';
import { closeLivePosition, closeLivePositionAndCancelOrders } from './close-live-position';
import { closePaperPosition, closePaperPositionAndCancelOrders } from './close-paper-position';
import { reverseLivePosition } from './reverse-live-position';
import { reversePaperPosition } from './reverse-paper-position';

const positionOfTheButton = z.object({
  walletId: z.string(),
  symbol: z.string(),
  positionId: z.string().optional(),
});

const assertClosableByTheButton = (wallet: Wallet): void => {
  if (isPaperWallet(wallet)) return;
  assertNotLiveSpot(wallet, wallet.marketType);
  assertFuturesWallet(wallet);
};

export const positionMutationsRouter = router({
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
        leverage: z.number().min(LEVERAGE_LIMITS.MIN).max(LEVERAGE_LIMITS.MAX).optional(),
        marginType: z.enum(['ISOLATED', 'CROSSED']).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      assertFuturesWallet(await walletQueries.getByIdAndUser(input.walletId, ctx.user.id));

      const { symbol, side } = input;
      const leverage = input.leverage ?? 1;
      const riskRewardRatio = rewardToRiskOrRefuse(input);
      if (riskRewardRatio) logger.info({ symbol, side, leverage, riskRewardRatio }, '✓ Risk/Reward ratio validated for futures position');

      const positionId = generateEntityId();
      const liquidationPrice = calculateLiquidationPrice({
        entryPrice: parseFloat(input.entryPrice),
        quantity: parseFloat(input.entryQty),
        leverage,
        side,
      });

      await ctx.db.insert(positions).values({
        id: positionId,
        userId: ctx.user.id,
        walletId: input.walletId,
        symbol,
        side,
        entryPrice: input.entryPrice,
        entryQty: input.entryQty,
        currentPrice: input.entryPrice,
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        setupId: input.setupId,
        status: 'open',
        marketType: 'FUTURES',
        leverage,
        marginType: 'CROSSED',
        liquidationPrice: liquidationPrice.toString(),
        accumulatedFunding: '0',
      });

      return { id: positionId, liquidationPrice };
    }),

  closePosition: protectedProcedure
    .input(positionOfTheButton)
    .mutation(async ({ input: { walletId, symbol, positionId }, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(walletId, ctx.user.id);
      assertClosableByTheButton(wallet);

      const request = { db: ctx.db, userId: ctx.user.id, wallet, symbol };
      try {
        return await (isPaperWallet(wallet) && positionId
          ? closePaperPosition({ ...request, positionId })
          : closeLivePosition({ ...request, turn }));
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  reversePosition: protectedProcedure
    .input(positionOfTheButton)
    .mutation(async ({ input: { walletId, symbol, positionId }, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(walletId, ctx.user.id);
      assertFuturesWallet(wallet);

      const request = { db: ctx.db, userId: ctx.user.id, wallet, symbol };
      try {
        if (!isPaperWallet(wallet)) return await reverseLivePosition({ ...request, turn });
        if (!positionId) throw badRequest('positionId is required for paper wallets');
        return await reversePaperPosition({ ...request, positionId });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  closePositionAndCancelOrders: protectedProcedure
    .input(positionOfTheButton)
    .mutation(async ({ input: { walletId, symbol, positionId }, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(walletId, ctx.user.id);
      assertClosableByTheButton(wallet);

      const request = { db: ctx.db, userId: ctx.user.id, wallet, symbol };
      try {
        return await (isPaperWallet(wallet) && positionId
          ? closePaperPositionAndCancelOrders({ ...request, positionId })
          : closeLivePositionAndCancelOrders({ ...request, turn }));
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),
});
