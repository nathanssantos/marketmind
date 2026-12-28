import { and, eq } from 'drizzle-orm';
import { badRequest, conflict } from '../../utils/trpc-errors';
import { assertFuturesWallet } from '../../utils/trading-validation';
import { z } from 'zod';
import { orders, tradeExecutions } from '../../db/schema';
import { mapBinanceErrorToTRPC } from '../../utils/binanceErrorHandler';
import {
  cancelAllFuturesAlgoOrders,
  cancelAllFuturesOrders,
  cancelFuturesAlgoOrder,
  cancelFuturesOrder,
  createBinanceFuturesClient,
  getConfiguredLeverage,
  getOpenAlgoOrders,
  isPaperWallet,
  setLeverage,
  setMarginType,
  submitFuturesOrder,
} from '../../services/binance-futures-client';
import { walletQueries } from '../../services/database/walletQueries';
import { logger } from '../../services/logger';
import { getMinNotionalFilterService } from '../../services/min-notional-filter';
import { getScalpingScheduler } from '../../services/scalping/scalping-scheduler';
import { syncLiveWalletSnapshot } from '../../services/wallet-snapshot';
import { getWebSocketService } from '../../services/websocket';
import { protectedProcedure, router } from '../../trpc';
import { formatPriceForBinance, formatQuantityForBinance } from '../../utils/formatters';
import { generateEntityId } from '../../utils/id';
import { cancelLiveConditionalEntry, errorOfTheExchange, isEntryOrder } from '../../services/trading/cancel-live-conditional-entry';
import { settleCancelledLiveEntry } from '../../services/trading/cancelled-live-entry';
import { cancelPaperOrders, placePaperOrder } from '../../services/trading/paper-order-engine';
import { keepEntryInDoubt } from '../../services/trading/entry-in-doubt';
import { refuseEntryPassedByAClose } from '../../services/trading/entry-behind-close';
import { takeTurn, withWriteLock } from '../../services/write-op-mutex';
import { handleConditionalOrder, handleMarketOrderProtection } from './order-helpers';

export const orderMutationsRouter = router({
  createOrder: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        side: z.enum(['BUY', 'SELL']),
        type: z.enum(['MARKET', 'LIMIT', 'STOP', 'STOP_MARKET', 'TAKE_PROFIT', 'TAKE_PROFIT_MARKET']),
        quantity: z.string(),
        price: z.string().optional(),
        stopPrice: z.string().optional(),
        reduceOnly: z.boolean().optional(),
        setupId: z.string().optional(),
        setupType: z.string().optional(),
        leverage: z.number().min(1).max(125).optional(),
        marginType: z.enum(['ISOLATED', 'CROSSED']).optional(),
        stopLoss: z.string().optional(),
        takeProfit: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (!wallet.isActive) throw badRequest('Wallet is inactive');
      assertFuturesWallet(wallet);

      if (!input.reduceOnly && getScalpingScheduler().isSymbolBeingScalped(input.walletId, input.symbol)) {
        throw conflict(`Cannot trade ${input.symbol}: scalping is active on this symbol. Stop scalping first.`);
      }

      // Serialize this createOrder against any concurrent close/cancel/
      // reverse on the same (walletId, symbol). Without this, "close
      // LONG, immediately open SHORT" can race — both mutations submit
      // to Binance in parallel, observe pre-other-mutation state, and
      // the DB ends up in a torn state.
      return withWriteLock(input.walletId, input.symbol, async () => {

      try {
        if (isPaperWallet(wallet)) {
          const paperOrder = await placePaperOrder({
            userId: ctx.user.id,
            walletId: input.walletId,
            symbol: input.symbol,
            side: input.side,
            type: input.type,
            quantity: input.quantity,
            marketType: 'FUTURES',
            price: input.price,
            stopPrice: input.stopPrice,
            reduceOnly: input.reduceOnly,
            setupId: input.setupId,
            setupType: input.setupType,
            stopLoss: input.stopLoss,
            takeProfit: input.takeProfit,
            leverage: input.leverage,
          });

          const paperOpenExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return { ...paperOrder, walletId: input.walletId, openExecutions: paperOpenExecutions };
        }

        const client = createBinanceFuturesClient(wallet);

        if (input.leverage) await setLeverage(client, input.symbol, input.leverage);
        await setMarginType(client, input.symbol, 'CROSSED');

        // Read post-setLeverage value from accountInfoV3 — V3 positionRisk
        // dropped leverage entirely, so we can't use the position wrapper
        // for "what leverage will this order use" anymore.
        const actualLeverage = await getConfiguredLeverage(client, input.symbol);

        const symbolFiltersMap = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
        const filters = symbolFiltersMap.get(input.symbol);
        const tickSize = filters?.tickSize?.toString();
        const stepSize = filters?.stepSize?.toString();

        const isConditionalOrder =
          input.type === 'STOP_MARKET' || input.type === 'TAKE_PROFIT_MARKET';

        if (!input.reduceOnly) refuseEntryPassedByAClose({ walletId: input.walletId, symbol: input.symbol, turn });

        if (isConditionalOrder) {
          return await handleConditionalOrder(ctx, input, client, tickSize, stepSize, actualLeverage);
        }

        const futuresOrder = await submitFuturesOrder(client, {
          symbol: input.symbol,
          side: input.side,
          type: input.type,
          quantity: formatQuantityForBinance(parseFloat(input.quantity), stepSize),
          price: input.price ? formatPriceForBinance(parseFloat(input.price), tickSize) : undefined,
          stopPrice: input.stopPrice ? formatPriceForBinance(parseFloat(input.stopPrice), tickSize) : undefined,
          reduceOnly: input.reduceOnly,
          timeInForce: input.type === 'LIMIT' ? 'GTC' : undefined,
        }).catch(async (error: unknown) => {
          if (!input.reduceOnly) await keepEntryInDoubt(error, { ...input, wallet });
          throw error;
        });

        await ctx.db.insert(orders).values({
          orderId: futuresOrder.orderId,
          userId: ctx.user.id,
          walletId: input.walletId,
          symbol: futuresOrder.symbol,
          side: futuresOrder.side,
          type: futuresOrder.type,
          price: futuresOrder.price,
          origQty: futuresOrder.origQty,
          executedQty: futuresOrder.executedQty,
          status: futuresOrder.status,
          timeInForce: futuresOrder.timeInForce,
          time: futuresOrder.time,
          updateTime: futuresOrder.updateTime,
          setupId: input.setupId,
          setupType: input.setupType,
          marketType: 'FUTURES',
          reduceOnly: futuresOrder.reduceOnly,
          stopLossIntent: input.stopLoss,
          takeProfitIntent: input.takeProfit,
        });

        const orderDirection = input.side === 'BUY' ? 'LONG' : 'SHORT';
        const oppositeDirection = orderDirection === 'LONG' ? 'SHORT' : 'LONG';

        if (input.type !== 'MARKET' && futuresOrder.status === 'NEW') {
          const [existingOpposite] = await ctx.db
            .select({ id: tradeExecutions.id })
            .from(tradeExecutions)
            .where(
              and(
                eq(tradeExecutions.walletId, input.walletId),
                eq(tradeExecutions.symbol, input.symbol),
                eq(tradeExecutions.side, oppositeDirection),
                eq(tradeExecutions.status, 'open'),
                eq(tradeExecutions.marketType, 'FUTURES')
              )
            )
            .limit(1);

          const isReduceOrder = input.reduceOnly ?? !!existingOpposite;

          if (!isReduceOrder) {
            await ctx.db.insert(tradeExecutions).values({
              id: generateEntityId(),
              userId: ctx.user.id,
              walletId: input.walletId,
              symbol: input.symbol,
              side: orderDirection,
              entryOrderId: futuresOrder.orderId,
              entryPrice: input.price ?? '0',
              limitEntryPrice: input.price,
              quantity: input.quantity,
              stopLoss: input.stopLoss,
              takeProfit: input.takeProfit,
              status: 'pending',
              openedAt: new Date(),
              entryOrderType: 'LIMIT',
              marketType: 'FUTURES',
              leverage: actualLeverage,
            });
            logger.info({ symbol: input.symbol, orderId: futuresOrder.orderId }, '[createOrder] Created pending tradeExecution for manual LIMIT order');
          } else {
            logger.info({ symbol: input.symbol, orderId: futuresOrder.orderId, existingOpposite: existingOpposite?.id }, '[createOrder] Skipped pending execution — reduce order against existing position');
          }
        }

        if (input.type === 'MARKET') {
          await handleMarketOrderProtection(ctx, input, futuresOrder, wallet, orderDirection, actualLeverage);
        }

        const orderResult = {
          orderId: futuresOrder.orderId,
          symbol: futuresOrder.symbol,
          side: futuresOrder.side,
          type: futuresOrder.type,
          status: futuresOrder.status,
          price: futuresOrder.price,
          quantity: futuresOrder.origQty,
          executedQty: futuresOrder.executedQty,
        };

        const wsService = getWebSocketService();
        if (wsService) wsService.emitOrderCreated(input.walletId, orderResult);

        // Synchronous wallet refresh — MARKET fills move balance/margin
        // immediately; LIMIT/STOP locks/unlocks margin too. Either way
        // the frontend's max-position-size sizer needs the fresh
        // capital before the user clicks again.
        const walletSnapshot = await syncLiveWalletSnapshot(ctx, wallet, client);

        // Both `getOpenOrders` (Phase 5) and `getPositions` (Phase 6)
        // now read fresh per call — orders from DB, positions from REST
        // without a cache layer. No invalidation needed on this path.

        const openExecutions = await ctx.db.select().from(tradeExecutions)
          .where(and(
            eq(tradeExecutions.walletId, input.walletId),
            eq(tradeExecutions.userId, ctx.user.id),
            eq(tradeExecutions.status, 'open'),
          ));

        return { ...orderResult, openExecutions, walletSnapshot };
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

      try {
        if (isPaperWallet(wallet)) {
          await withWriteLock(input.walletId, input.symbol, () =>
            cancelPaperOrders({ walletId: input.walletId, orderId: input.orderId })
          );

          const paperOpenExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return { orderId: input.orderId, symbol: input.symbol, status: 'CANCELED', walletId: input.walletId, openExecutions: paperOpenExecutions };
        }

        const [dbOrder] = await ctx.db.select().from(orders).where(and(eq(orders.walletId, input.walletId), eq(orders.orderId, input.orderId))).limit(1);
        const isAlgoOrder = input.isAlgo ?? (dbOrder && (dbOrder.type === 'STOP_MARKET' || dbOrder.type === 'TAKE_PROFIT_MARKET'));

        const client = createBinanceFuturesClient(wallet);
        if (isAlgoOrder) {
          const isEntry = await isEntryOrder({ wallet, orderId: input.orderId });
          await (isEntry
            ? cancelLiveConditionalEntry({ wallet, symbol: input.symbol, orderId: input.orderId })
            : cancelFuturesAlgoOrder(client, input.orderId));
        } else {
          await cancelFuturesOrder(client, input.symbol, input.orderId);
        }

        const settlement = isAlgoOrder
          ? 'NO_PENDING_ENTRY'
          : await settleCancelledLiveEntry({ wallet, symbol: input.symbol, orderId: input.orderId });
        const isLeftToTheEntry = settlement !== 'NO_PENDING_ENTRY';

        if (!isLeftToTheEntry) {
          await ctx.db
            .update(orders)
            .set({ status: 'CANCELED', updateTime: Date.now() })
            .where(and(eq(orders.walletId, input.walletId), eq(orders.orderId, input.orderId)));
        }

        const cancelledExecs = isLeftToTheEntry
          ? []
          : await ctx.db
              .update(tradeExecutions)
              .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
              .where(and(
                eq(tradeExecutions.walletId, input.walletId),
                eq(tradeExecutions.entryOrderId, input.orderId),
                eq(tradeExecutions.status, 'pending'),
              ))
              .returning();

        const openExecutions = await ctx.db.select().from(tradeExecutions)
          .where(and(
            eq(tradeExecutions.walletId, input.walletId),
            eq(tradeExecutions.userId, ctx.user.id),
            eq(tradeExecutions.status, 'open'),
          ));

        const cancelWsService = getWebSocketService();
        if (cancelWsService && !isLeftToTheEntry) {
          cancelWsService.emitOrderCancelled(input.walletId, input.orderId);
          for (const exec of cancelledExecs) {
            cancelWsService.emitOrderUpdate(input.walletId, { id: exec.id, status: 'cancelled' });
            cancelWsService.emitPositionUpdate(input.walletId, exec);
          }
        }

        // Cancel releases locked margin on a pending LIMIT/STOP order —
        // available balance shifts. Sync so the frontend's max-position-
        // size sizer doesn't undercount margin on the next click.
        const walletSnapshot = await syncLiveWalletSnapshot(ctx, wallet, client);

        // No OPEN_ORDERS cache to invalidate — the WS handler already
        // wrote `status = 'CANCELED'` to the DB and `getOpenOrders`
        // reads from there directly.
        return { orderId: input.orderId, symbol: input.symbol, status: 'CANCELED', walletId: input.walletId, openExecutions, walletSnapshot };
      } catch (error) {
        throw errorOfTheExchange(error);
      }
    }),

  cancelAllAlgoOrders: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (isPaperWallet(wallet)) {
        logger.info({ symbol: input.symbol }, 'Paper wallet - skipping algo order cancellation');
        return { success: true, cancelled: 0 };
      }

      try {
        const client = createBinanceFuturesClient(wallet);
        const openOrders = await getOpenAlgoOrders(client, input.symbol);
        const orderCount = openOrders.length;

        if (orderCount === 0) {
          logger.info({ symbol: input.symbol }, 'No algo orders to cancel');
          return { success: true, cancelled: 0 };
        }

        await cancelAllFuturesAlgoOrders(client, input.symbol);
        logger.info({ symbol: input.symbol, cancelled: orderCount }, 'Cancelled all algo orders for symbol');

        return { success: true, cancelled: orderCount };
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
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

      if (isPaperWallet(wallet)) {
        const cancelled = await withWriteLock(input.walletId, input.symbol, () =>
          cancelPaperOrders({ walletId: input.walletId, symbol: input.symbol })
        );

        logger.info({ symbol: input.symbol, cancelled: cancelled.length }, 'Paper wallet - cancelled pending orders');
        return { success: true, cancelled: cancelled.length };
      }

      try {
        const client = createBinanceFuturesClient(wallet);
        await cancelAllFuturesOrders(client, input.symbol);
        logger.info({ symbol: input.symbol }, 'Cancelled all regular orders for symbol');

        return { success: true };
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),
});
