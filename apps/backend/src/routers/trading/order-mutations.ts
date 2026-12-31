import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { orders, tradeExecutions } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-client';
import { errorOfTheExchange } from '../../services/binance/binance-error-handler';
import { walletQueries } from '../../services/database/walletQueries';
import { listOpenExecutions } from '../../services/executions/open-executions';
import { takeTurn, withWriteLock } from '../../services/executions/write-op-mutex';
import { cancelsNotConfirmed } from '../../services/trading/cancel-all-live-orders';
import { answerForAnEndedPaperOrder, cancelLiveOrder, type CancelAnswer } from '../../services/trading/end-of-cancelled-order';
import { cancelPaperOrders } from '../../services/trading/paper-order-engine';
import { isLiveBinanceSpotWallet } from '../../services/wallets/wallet-snapshot';
import { getWebSocketService } from '../../services/websocket';
import { protectedProcedure, router } from '../../trpc';
import { assertNotLiveSpot } from '../../utils/trading-validation';
import { badRequest } from '../../utils/trpc-errors';
import { createOrder, refusedOrderOf } from './create-order/create-order';
import { createOrderInput } from './create-order/create-order-input';
import { withResolvedQuantity } from './create-order/resolve-order-quantity';

const answerOfTheCancel = (status: CancelAnswer): { status: CancelAnswer; reason?: string } =>
  status === 'NOT_CONFIRMED' ? { status, reason: cancelsNotConfirmed(1).message } : { status };

export const orderMutationsRouter = router({
  createOrder: protectedProcedure
    .input(createOrderInput)
    .mutation(async ({ input: request, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(request.walletId, ctx.user.id);

      if (!wallet.isActive) throw badRequest('Wallet is inactive');

      if (wallet.marketType && wallet.marketType !== request.marketType) {
        throw badRequest(`Cannot create ${request.marketType} order on ${wallet.marketType} wallet`);
      }
      if (!isLiveBinanceSpotWallet(wallet)) assertNotLiveSpot(wallet, request.marketType);

      const order = await withResolvedQuantity(wallet, request);

      try {
        return await createOrder({ db: ctx.db, userId: ctx.user.id, wallet, turn, order });
      } catch (error) {
        throw refusedOrderOf(error);
      }
    }),

  cancelOrder: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        orderId: z.string(),
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (wallet.marketType && wallet.marketType !== input.marketType) {
        throw badRequest(`Cannot cancel ${input.marketType} order on ${wallet.marketType} wallet`);
      }

      try {
        if (isPaperWallet(wallet)) {
          const cancelledPaperOrders = await withWriteLock(input.walletId, input.symbol, () =>
            cancelPaperOrders({ walletId: input.walletId, orderId: input.orderId })
          );
          const paperAnswer = cancelledPaperOrders.length > 0
            ? 'CANCELED'
            : await answerForAnEndedPaperOrder({ wallet, orderId: input.orderId });

          const paperOpenExecs = await listOpenExecutions(ctx.db, { walletId: input.walletId, userId: ctx.user.id });

          return {
            orderId: input.orderId,
            symbol: input.symbol,
            ...answerOfTheCancel(paperAnswer),
            walletId: input.walletId,
            openExecutions: paperOpenExecs,
          };
        }

        const { answer, areRowsLeftAsTheyAre } = await cancelLiveOrder({ wallet, symbol: input.symbol, orderId: input.orderId }, input.marketType);

        if (!areRowsLeftAsTheyAre) {
          await ctx.db
            .update(orders)
            .set({ status: 'CANCELED', updateTime: Date.now() })
            .where(and(eq(orders.walletId, input.walletId), eq(orders.orderId, input.orderId)));
        }

        const cancelledExecs = areRowsLeftAsTheyAre
          ? []
          : await ctx.db
              .update(tradeExecutions)
              .set({ status: 'cancelled', updatedAt: new Date() })
              .where(
                and(
                  eq(tradeExecutions.walletId, input.walletId),
                  eq(tradeExecutions.entryOrderId, input.orderId),
                  eq(tradeExecutions.status, 'pending')
                )
              )
              .returning();

        const openExecutions = await listOpenExecutions(ctx.db, { walletId: input.walletId, userId: ctx.user.id });

        const wsService = getWebSocketService();
        if (wsService && !areRowsLeftAsTheyAre) {
          wsService.emitOrderCancelled(input.walletId, input.orderId);
          for (const exec of cancelledExecs) {
            wsService.emitOrderUpdate(input.walletId, { id: exec.id, status: 'cancelled' });
            wsService.emitPositionUpdate(input.walletId, exec);
          }
        }

        return {
          orderId: input.orderId,
          symbol: input.symbol,
          ...answerOfTheCancel(answer),
          walletId: input.walletId,
          openExecutions,
        };
      } catch (error) {
        throw errorOfTheExchange(error);
      }
    }),
});
