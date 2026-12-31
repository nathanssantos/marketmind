import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { orders } from '../../db/schema';
import { logger } from '../../logging/logger';
import { errorOfTheExchange, mapBinanceErrorToTRPC } from '../../services/binance/binance-error-handler';
import {
  cancelFuturesAlgoOrder,
  cancelFuturesOrder,
  createBinanceFuturesClient,
  isPaperWallet,
} from '../../services/binance/binance-futures-client';
import { walletQueries } from '../../services/database/walletQueries';
import { listOpenExecutions } from '../../services/executions/open-executions';
import { takeTurn, withWriteLock } from '../../services/executions/write-op-mutex';
import { cancelWaitingSpotOrders } from '../../services/spot/waiting-spot-orders';
import { cancelAllLiveOrders, cancelsNotConfirmed } from '../../services/trading/cancel-all-live-orders';
import { cancelLiveConditionalEntry, isEntryOrder } from '../../services/trading/cancel-live-conditional-entry';
import { cancelLiveOrder } from '../../services/trading/end-of-cancelled-order';
import { cancelPaperOrders, placePaperOrder } from '../../services/trading/paper-order-engine';
import { settleCancelledOrder } from '../../services/trading/settle-cancelled-order';
import { isLiveBinanceSpotWallet, syncLiveWalletSnapshot } from '../../services/wallets/wallet-snapshot';
import { protectedProcedure, router } from '../../trpc';
import { assertFuturesWallet } from '../../utils/trading-validation';
import { badRequest } from '../../utils/trpc-errors';
import { createFuturesOrder, type FuturesOrderRequest, type PlacedFuturesOrder } from './create-futures-order';
import { futuresOrderInput } from './futures-order-input';

const createPaperFuturesOrder = async ({ db, userId, order }: FuturesOrderRequest): Promise<PlacedFuturesOrder> => {
  const { walletId } = order;
  const paperOrder = await placePaperOrder({
    userId,
    walletId,
    symbol: order.symbol,
    side: order.side,
    type: order.type,
    quantity: order.quantity,
    marketType: 'FUTURES',
    price: order.price,
    stopPrice: order.stopPrice,
    reduceOnly: order.reduceOnly,
    setupId: order.setupId,
    setupType: order.setupType,
    stopLoss: order.stopLoss,
    takeProfit: order.takeProfit,
    leverage: order.leverage,
  });
  return { ...paperOrder, walletId, openExecutions: await listOpenExecutions(db, { walletId, userId }) };
};

export const orderMutationsRouter = router({
  createOrder: protectedProcedure
    .input(futuresOrderInput)
    .mutation(async ({ input, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (!wallet.isActive) throw badRequest('Wallet is inactive');
      assertFuturesWallet(wallet);

      return withWriteLock(input.walletId, input.symbol, async () => {
        const request = { db: ctx.db, userId: ctx.user.id, wallet, turn, order: input };
        try {
          return await (isPaperWallet(wallet) ? createPaperFuturesOrder(request) : createFuturesOrder(request));
        } catch (error) {
          throw mapBinanceErrorToTRPC(error);
        }
      });
    }),

  cancelOrder: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        orderId: z.string(),
        isAlgo: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      const isSpotOrder = isLiveBinanceSpotWallet(wallet) && !input.isAlgo;
      if (!isPaperWallet(wallet) && !isSpotOrder) assertFuturesWallet(wallet);

      try {
        if (isPaperWallet(wallet)) {
          await withWriteLock(input.walletId, input.symbol, () =>
            cancelPaperOrders({ walletId: input.walletId, orderId: input.orderId })
          );

          const paperOpenExecutions = await listOpenExecutions(ctx.db, { walletId: input.walletId, userId: ctx.user.id });

          return { orderId: input.orderId, symbol: input.symbol, status: 'CANCELED', walletId: input.walletId, openExecutions: paperOpenExecutions };
        }

        if (isSpotOrder) {
          const { answer } = await cancelLiveOrder({ wallet, symbol: input.symbol, orderId: input.orderId }, 'SPOT');
          if (answer === 'NOT_CONFIRMED') throw cancelsNotConfirmed(1);
          const spotTrades = await listOpenExecutions(ctx.db, { walletId: input.walletId, userId: ctx.user.id });
          return { orderId: input.orderId, symbol: input.symbol, status: answer, walletId: input.walletId, openExecutions: spotTrades };
        }

        const [dbOrder] = await ctx.db.select().from(orders).where(and(eq(orders.walletId, input.walletId), eq(orders.orderId, input.orderId))).limit(1);
        const isAlgoOrder = input.isAlgo ?? (dbOrder?.type === 'STOP_MARKET' || dbOrder?.type === 'TAKE_PROFIT_MARKET');

        const client = createBinanceFuturesClient(wallet);
        if (isAlgoOrder) {
          const isEntry = await isEntryOrder({ wallet, orderId: input.orderId });
          await (isEntry
            ? cancelLiveConditionalEntry({ wallet, symbol: input.symbol, orderId: input.orderId })
            : cancelFuturesAlgoOrder(client, input.orderId));
        } else {
          await cancelFuturesOrder(client, input.symbol, input.orderId);
        }

        await settleCancelledOrder({ wallet, symbol: input.symbol, orderId: input.orderId, isConditional: isAlgoOrder });

        const openExecutions = await listOpenExecutions(ctx.db, { walletId: input.walletId, userId: ctx.user.id });

        const walletSnapshot = await syncLiveWalletSnapshot(ctx, wallet, client);

        return { orderId: input.orderId, symbol: input.symbol, status: 'CANCELED', walletId: input.walletId, openExecutions, walletSnapshot };
      } catch (error) {
        throw errorOfTheExchange(error);
      }
    }),

  cancelAllOrders: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      if (isLiveBinanceSpotWallet(wallet)) {
        const cancelledOrderIds = await cancelWaitingSpotOrders({ wallet, symbol: input.symbol });
        return { success: true, cancelled: cancelledOrderIds.length, cancelledOrderIds };
      }
      if (!isPaperWallet(wallet)) assertFuturesWallet(wallet);

      if (isPaperWallet(wallet)) {
        const cancelled = await withWriteLock(input.walletId, input.symbol, () =>
          cancelPaperOrders({ walletId: input.walletId, symbol: input.symbol })
        );

        logger.info({ symbol: input.symbol, cancelled: cancelled.length }, 'Paper wallet - cancelled pending orders');
        return { success: true, cancelled: cancelled.length };
      }

      try {
        const cancelledOrderIds = await cancelAllLiveOrders({ wallet, symbol: input.symbol });

        return { success: true, cancelled: cancelledOrderIds.length, cancelledOrderIds };
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),
});
