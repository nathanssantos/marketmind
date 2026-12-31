import type { ExchangeId, PositionSide } from '@marketmind/types';
import { PROTECTION_MODES } from '@marketmind/types';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ALGO_ORDER_DEFAULTS, DEAD_ALGO_ORDER_STATUSES } from '../../constants/algo-orders';
import type { DatabaseType } from '../../db/client';
import { orders, tradeExecutions, type NewTradeExecution, type Wallet } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-client';
import { getFuturesClient } from '../../exchange';
import { createMarketClient } from '../../services/market-client-factory';
import { walletQueries } from '../../services/database/walletQueries';
import { logger } from '../../logging/logger';
import { placeSpotOrder, quantityHeldAt } from '../../services/spot/place-spot-order';
import { broadcastStoredExecution } from '../../services/executions/stored-execution-broadcast';
import { getWebSocketService } from '../../services/websocket';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { formatPriceForBinance, formatQuantityForBinance } from '../../utils/formatters';
import { calculateQtyFromPercent } from '../../services/trading/order-quantity';
import { cancelsNotConfirmed } from '../../services/trading/cancel-all-live-orders';
import { answerForAnEndedPaperOrder, cancelLiveOrder, type CancelAnswer } from '../../services/trading/end-of-cancelled-order';
import { storeExchangeEntryFill } from '../../services/trading/entry-fill';
import { listLegsUnmetByProtectionInPlace, placeEntryProtection } from '../../services/trading/entry-protection';
import { linkProtectionOfNewEntry } from '../../services/trading/link-entry-protection';
import { applyTicketProtectionToPositionAdd } from '../../services/trading/position-add-protection';
import { generateFuturesClientOrderId, submitRecoveringUnknownOutcome } from '../../services/trading/submit-outcome-recovery';
import { cancelPaperOrders, placePaperOrder } from '../../services/trading/paper-order-engine';
import { keepEntryInDoubt } from '../../services/trading/entry-in-doubt';
import { refuseEntryPassedByAClose } from '../../services/trading/entry-behind-close';
import { isLiveBinanceSpotWallet } from '../../services/wallets/wallet-snapshot';
import { takeTurn, withWriteLock } from '../../services/executions/write-op-mutex';
import { protectedProcedure, router } from '../../trpc';
import { generateEntityId } from '../../utils/id';
import { badRequest } from '../../utils/trpc-errors';
import { assertNotLiveSpot } from '../../utils/trading-validation';
import { errorOfTheExchange } from '../../services/binance/binance-error-handler';

interface ProtectionOrderIds {
  stopLossAlgoId: string | null;
  stopLossOrderId: string | null;
  takeProfitAlgoId: string | null;
  takeProfitOrderId: string | null;
}

const hasProtectionOrders = (execution: ProtectionOrderIds): boolean =>
  Boolean(execution.stopLossAlgoId ?? execution.stopLossOrderId ?? execution.takeProfitAlgoId ?? execution.takeProfitOrderId);

const storeNewEntry = async (db: DatabaseType, entry: NewTradeExecution): Promise<void> => {
  const [stored] = await db.insert(tradeExecutions).values(entry).returning();
  if (stored) broadcastStoredExecution(stored);
};

const UNREAD_LEVERAGE = 1;

interface FuturesOrderSetup {
  leverage: number;
  markPrice: number | null;
}

const ORDER_WITHOUT_FUTURES_SETUP: FuturesOrderSetup = { leverage: UNREAD_LEVERAGE, markPrice: null };

const prepareFuturesOrder = async ({ wallet, symbol, needsMarkPrice }: { wallet: Wallet; symbol: string; needsMarkPrice: boolean }): Promise<FuturesOrderSetup> => {
  const { createBinanceFuturesClient, getConfiguredLeverage, setMarginType } = await import('../../services/binance/binance-futures-client');
  const client = createBinanceFuturesClient(wallet);
  const [, leverage, markPrice] = await Promise.allSettled([
    setMarginType(client, symbol, 'CROSSED').catch(() => {
      logger.warn({ symbol }, 'Could not apply margin type — proceeding with current settings');
    }),
    getConfiguredLeverage(client, symbol).catch(() => {
      logger.warn({ symbol }, 'Could not read leverage from exchange');
      return UNREAD_LEVERAGE;
    }),
    needsMarkPrice ? client.getMarkPrice({ symbol }).then((ticker) => parseFloat(String(ticker.markPrice))) : null,
  ]);
  if (markPrice.status === 'rejected') throw markPrice.reason;
  return { leverage: leverage.status === 'fulfilled' ? leverage.value : UNREAD_LEVERAGE, markPrice: markPrice.value };
};

const answerOfTheCancel = (status: CancelAnswer): { status: CancelAnswer; reason?: string } =>
  status === 'NOT_CONFIRMED' ? { status, reason: cancelsNotConfirmed(1).message } : { status };

export const orderMutationsRouter = router({
  createOrder: protectedProcedure
    .input(
      z
        .object({
          walletId: z.string(),
          symbol: z.string(),
          side: z.enum(['BUY', 'SELL']),
          type: z.enum([
            'LIMIT',
            'MARKET',
            'STOP_LOSS',
            'STOP_LOSS_LIMIT',
            'TAKE_PROFIT',
            'TAKE_PROFIT_LIMIT',
            'STOP_MARKET',
            'TAKE_PROFIT_MARKET',
          ]),
          quantity: z.string().optional(),
          percent: z.number().min(0.01).max(100).optional(),
          referencePrice: z.number().positive().optional(),
          price: z.string().optional(),
          stopPrice: z.string().optional(),
          setupId: z.string().optional(),
          setupType: z.string().optional(),
          marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
          reduceOnly: z.boolean().optional(),
          stopLoss: z.string().optional(),
          takeProfit: z.string().optional(),
          protectionMode: z.enum(PROTECTION_MODES).default('OCO'),
        })
        .refine(
          (v) => (v.quantity !== undefined) !== (v.percent !== undefined),
          { message: 'Exactly one of quantity or percent must be provided' }
        )
    )
    .mutation(async ({ input: rawInput, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(rawInput.walletId, ctx.user.id);

      if (!wallet.isActive) throw badRequest('Wallet is inactive');

      if (wallet.marketType && wallet.marketType !== rawInput.marketType) {
        throw badRequest(`Cannot create ${rawInput.marketType} order on ${wallet.marketType} wallet`);
      }
      const isLiveSpot = isLiveBinanceSpotWallet(wallet);
      if (!isLiveSpot) assertNotLiveSpot(wallet, rawInput.marketType);

      let resolvedQuantity = rawInput.quantity;
      if (rawInput.percent !== undefined && isLiveSpot && rawInput.side === 'SELL') {
        resolvedQuantity = await quantityHeldAt(wallet, rawInput.symbol, rawInput.percent);
      } else if (rawInput.percent !== undefined) {
        const refPrice =
          rawInput.referencePrice ??
          (rawInput.price ? parseFloat(rawInput.price) : 0) ??
          (rawInput.stopPrice ? parseFloat(rawInput.stopPrice) : 0);
        if (!refPrice || refPrice <= 0) {
          throw badRequest('referencePrice (or price/stopPrice) is required when percent is provided');
        }
        const computed = await calculateQtyFromPercent({
          wallet,
          symbol: rawInput.symbol,
          marketType: rawInput.marketType,
          percent: rawInput.percent,
          price: refPrice,
        });
        resolvedQuantity = computed.quantity;
        logger.info({ walletId: wallet.id, symbol: rawInput.symbol, percent: rawInput.percent, leverage: computed.leverage, balance: computed.balance, notional: computed.notional, quantity: resolvedQuantity }, 'Computed quantity from percent (server-side)');
      }

      if (!resolvedQuantity) throw badRequest('Quantity resolution failed');

      const input = { ...rawInput, quantity: resolvedQuantity };

      try {
        if (isPaperWallet(wallet)) {
          const paperOrder = await withWriteLock(input.walletId, input.symbol, () =>
            placePaperOrder({
              userId: ctx.user.id,
              walletId: input.walletId,
              symbol: input.symbol,
              side: input.side,
              type: input.type,
              quantity: input.quantity,
              marketType: input.marketType,
              exchange: wallet.exchange as ExchangeId | null,
              price: input.price,
              stopPrice: input.stopPrice,
              reduceOnly: input.reduceOnly,
              setupId: input.setupId,
              setupType: input.setupType,
              stopLoss: input.stopLoss,
              takeProfit: input.takeProfit,
              protectionMode: input.protectionMode,
            })
          );

          const paperOpenExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return { ...paperOrder, walletId: input.walletId, openExecutions: paperOpenExecutions };
        }

        if (isLiveSpot) {
          const placed = await placeSpotOrder({ ...input, wallet });
          return {
            orderId: placed.orderId,
            symbol: placed.symbol,
            side: placed.side,
            type: placed.type,
            status: placed.status,
            price: placed.price,
            quantity: placed.origQty,
            executedQty: placed.executedQty,
            marketType: input.marketType,
            walletId: input.walletId,
            openExecutions: await ctx.db.select().from(tradeExecutions)
              .where(and(eq(tradeExecutions.walletId, input.walletId), eq(tradeExecutions.userId, ctx.user.id), eq(tradeExecutions.status, 'open'))),
            protectionErrors: [],
          };
        }

        const hasProtection = input.stopLoss !== undefined || input.takeProfit !== undefined;
        if (hasProtection && input.marketType === 'SPOT') {
          throw badRequest('Stop loss and take profit from the ticket are not available on live spot wallets yet');
        }
        const protectionErrors: string[] = [];

        const symbolFiltersMap = await getMinNotionalFilterService().getSymbolFilters(input.marketType);
        const filters = symbolFiltersMap.get(input.symbol);
        const tickSize = filters?.tickSize?.toString();
        const stepSize = filters?.stepSize?.toString();
        const priceAsSent = (price: string | undefined): string | undefined =>
          price ? formatPriceForBinance(parseFloat(price), tickSize) : undefined;
        const sentStopLoss = priceAsSent(input.stopLoss);
        const sentTakeProfit = priceAsSent(input.takeProfit);
        const attachedStopLoss = input.protectionMode === 'OCO' ? sentStopLoss : undefined;
        const attachedTakeProfit = input.protectionMode === 'OCO' ? sentTakeProfit : undefined;

        let orderInput = { ...input };
        const { leverage: futuresLeverage, markPrice } = input.marketType === 'FUTURES'
          ? await prepareFuturesOrder({ wallet, symbol: input.symbol, needsMarkPrice: input.type === 'LIMIT' && !!input.price })
          : ORDER_WITHOUT_FUTURES_SETUP;
        if (markPrice !== null && orderInput.price) {
          const orderPrice = parseFloat(orderInput.price);

          if (markPrice > 0) {
            const wouldCrossSpread =
              (orderInput.side === 'SELL' && orderPrice < markPrice) ||
              (orderInput.side === 'BUY' && orderPrice > markPrice);

            if (wouldCrossSpread) {
              logger.info({ symbol: orderInput.symbol, side: orderInput.side, orderPrice, markPrice }, 'Auto-correcting LIMIT to STOP_MARKET — order would cross spread');
              orderInput = {
                ...orderInput,
                type: 'STOP_MARKET',
                stopPrice: orderInput.price,
                price: undefined,
              };
            }
          }
        }

        const keepWhenInDoubt = async (error: unknown): Promise<never> => {
          const isFuturesEntry = orderInput.marketType === 'FUTURES' && !orderInput.reduceOnly;
          if (isFuturesEntry) {
            await keepEntryInDoubt(error, {
              ...orderInput,
              wallet,
              price: priceAsSent(orderInput.stopPrice ?? orderInput.price),
              stopLoss: sentStopLoss,
              takeProfit: sentTakeProfit,
              protectionMode: hasProtection ? input.protectionMode : undefined,
            });
          }
          throw error;
        };

        const isConditionalFuturesOrder =
          orderInput.marketType === 'FUTURES' &&
          (orderInput.type === 'STOP_MARKET' || orderInput.type === 'TAKE_PROFIT_MARKET');

        if (isConditionalFuturesOrder) {
          const triggerPrice = orderInput.stopPrice
            ? formatPriceForBinance(parseFloat(orderInput.stopPrice), tickSize)
            : orderInput.price
              ? formatPriceForBinance(parseFloat(orderInput.price), tickSize)
              : undefined;

          if (!triggerPrice) {
            throw badRequest('stopPrice is required for STOP_MARKET / TAKE_PROFIT_MARKET orders');
          }

          const triggerPriceNum = parseFloat(triggerPrice);
          const requestedQty = parseFloat(orderInput.quantity);
          const notional = requestedQty * triggerPriceNum;
          const minNotional = filters?.minNotional ?? 5;
          if (notional < minNotional) {
            throw badRequest(
              `Order notional ($${notional.toFixed(2)}) is below the minimum of $${minNotional} for ${orderInput.symbol}. Increase your position size % or deposit more funds.`,
            );
          }

          const futuresClient = getFuturesClient(wallet);
          const clientAlgoId = generateFuturesClientOrderId();
          if (!orderInput.reduceOnly) refuseEntryPassedByAClose({ walletId: wallet.id, symbol: orderInput.symbol, turn });
          const algoOrder = await submitRecoveringUnknownOutcome({
            clientOrderId: clientAlgoId,
            submit: () => futuresClient.submitAlgoOrder({
              symbol: orderInput.symbol,
              side: orderInput.side,
              type: orderInput.type as 'STOP_MARKET' | 'TAKE_PROFIT_MARKET',
              triggerPrice,
              quantity: formatQuantityForBinance(requestedQty, stepSize),
              workingType: ALGO_ORDER_DEFAULTS.workingType,
              priceProtect: ALGO_ORDER_DEFAULTS.priceProtect,
              clientAlgoId,
              ...(orderInput.reduceOnly && { reduceOnly: true }),
            }),
            findSubmitted: async () => {
              const found = await futuresClient.findAlgoOrderByClientId(clientAlgoId);
              return found && !DEAD_ALGO_ORDER_STATUSES.has(found.algoStatus) ? found : null;
            },
          }).catch(keepWhenInDoubt);

          await ctx.db.insert(orders).values({
            orderId: algoOrder.algoId,
            userId: ctx.user.id,
            walletId: orderInput.walletId,
            symbol: algoOrder.symbol,
            side: algoOrder.side,
            type: algoOrder.type,
            price: algoOrder.triggerPrice ?? triggerPrice,
            origQty: algoOrder.quantity,
            executedQty: '0',
            status: 'NEW',
            time: algoOrder.createTime,
            updateTime: algoOrder.updateTime,
            setupId: orderInput.setupId,
            setupType: orderInput.setupType,
            marketType: orderInput.marketType,
            reduceOnly: orderInput.reduceOnly,
            stopLossIntent: sentStopLoss,
            takeProfitIntent: sentTakeProfit,
            protectionMode: hasProtection ? input.protectionMode : undefined,
          });

          if (!orderInput.reduceOnly) {
            const intendedSide: PositionSide = orderInput.side === 'BUY' ? 'LONG' : 'SHORT';
            const oppositeDirection = intendedSide === 'LONG' ? 'SHORT' : 'LONG';
            const [existingOpposite] = await ctx.db
              .select({ id: tradeExecutions.id })
              .from(tradeExecutions)
              .where(
                and(
                  eq(tradeExecutions.walletId, orderInput.walletId),
                  eq(tradeExecutions.symbol, orderInput.symbol),
                  eq(tradeExecutions.side, oppositeDirection),
                  eq(tradeExecutions.status, 'open'),
                  eq(tradeExecutions.marketType, orderInput.marketType)
                )
              )
              .limit(1);

            if (existingOpposite) {
              await ctx.db.update(orders).set({ reduceOnly: true }).where(and(eq(orders.walletId, orderInput.walletId), eq(orders.orderId, algoOrder.algoId)));
            } else {
              await storeNewEntry(ctx.db, {
                id: generateEntityId(),
                userId: ctx.user.id,
                walletId: orderInput.walletId,
                symbol: orderInput.symbol,
                side: intendedSide,
                entryPrice: algoOrder.triggerPrice ?? triggerPrice,
                limitEntryPrice: algoOrder.triggerPrice ?? triggerPrice,
                quantity: String(algoOrder.quantity || orderInput.quantity),
                entryOrderId: algoOrder.algoId,
                entryOrderType: orderInput.type as 'STOP_MARKET' | 'TAKE_PROFIT_MARKET',
                status: 'pending',
                stopLoss: attachedStopLoss,
                takeProfit: attachedTakeProfit,
                originalStopLoss: attachedStopLoss,
                marketType: orderInput.marketType,
                openedAt: new Date(),
                leverage: futuresLeverage,
              });
            }
          }

          const algoOpenExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, orderInput.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return {
            orderId: algoOrder.algoId,
            symbol: algoOrder.symbol,
            side: algoOrder.side,
            type: algoOrder.type,
            status: 'NEW',
            price: algoOrder.triggerPrice ?? triggerPrice,
            quantity: algoOrder.quantity,
            executedQty: '0',
            marketType: orderInput.marketType,
            walletId: orderInput.walletId,
            openExecutions: algoOpenExecutions,
          };
        }

        const orderQty = parseFloat(orderInput.quantity);
        const orderPrice = parseFloat(orderInput.price ?? orderInput.stopPrice ?? '0');
        if (orderPrice > 0) {
          const notional = orderQty * orderPrice;
          const minNotional = filters?.minNotional ?? 5;
          if (notional < minNotional) {
            throw badRequest(
              `Order notional ($${notional.toFixed(2)}) is below the minimum of $${minNotional} for ${orderInput.symbol}. Increase your position size % or deposit more funds.`,
            );
          }
        }

        const marketClient = createMarketClient(wallet, orderInput.marketType);

        const [sameSideOpenBeforeSubmit] = await ctx.db
          .select({ id: tradeExecutions.id })
          .from(tradeExecutions)
          .where(
            and(
              eq(tradeExecutions.walletId, orderInput.walletId),
              eq(tradeExecutions.symbol, orderInput.symbol),
              eq(tradeExecutions.side, orderInput.side === 'BUY' ? 'LONG' : 'SHORT'),
              eq(tradeExecutions.status, 'open'),
              eq(tradeExecutions.marketType, orderInput.marketType)
            )
          )
          .limit(1);

        if (!orderInput.reduceOnly) refuseEntryPassedByAClose({ walletId: wallet.id, symbol: orderInput.symbol, turn });
        const binanceOrder = await marketClient.createOrder({
          symbol: orderInput.symbol,
          side: orderInput.side,
          type: orderInput.type,
          quantity: parseFloat(formatQuantityForBinance(orderQty, stepSize)),
          price: orderInput.price ? parseFloat(formatPriceForBinance(parseFloat(orderInput.price), tickSize)) : undefined,
          stopPrice: orderInput.stopPrice ? parseFloat(formatPriceForBinance(parseFloat(orderInput.stopPrice), tickSize)) : undefined,
          timeInForce: orderInput.type.includes('LIMIT') ? 'GTC' : undefined,
          reduceOnly: orderInput.reduceOnly,
        }).catch(keepWhenInDoubt);

        await ctx.db.insert(orders).values({
          orderId: binanceOrder.orderId,
          userId: ctx.user.id,
          walletId: orderInput.walletId,
          symbol: binanceOrder.symbol,
          side: binanceOrder.side,
          type: binanceOrder.type,
          price: binanceOrder.price,
          origQty: binanceOrder.origQty,
          executedQty: binanceOrder.executedQty,
          status: binanceOrder.status,
          timeInForce: binanceOrder.timeInForce,
          time: binanceOrder.time,
          updateTime: binanceOrder.updateTime,
          setupId: orderInput.setupId,
          setupType: orderInput.setupType,
          marketType: orderInput.marketType,
          reduceOnly: orderInput.reduceOnly,
          stopLossIntent: sentStopLoss,
          takeProfitIntent: sentTakeProfit,
          protectionMode: hasProtection ? input.protectionMode : undefined,
        });

        if (binanceOrder.status === 'NEW' && !orderInput.reduceOnly) {
          const rawTargetPrice = priceAsSent(orderInput.stopPrice ?? orderInput.price) ?? binanceOrder.price;
          const targetPrice = rawTargetPrice && rawTargetPrice !== '0' ? rawTargetPrice : null;
          if (targetPrice) {
            const intendedSide: PositionSide = orderInput.side === 'BUY' ? 'LONG' : 'SHORT';
            const oppositeDirection = intendedSide === 'LONG' ? 'SHORT' : 'LONG';
            const [existingOpposite] = await ctx.db
              .select({ id: tradeExecutions.id })
              .from(tradeExecutions)
              .where(
                and(
                  eq(tradeExecutions.walletId, orderInput.walletId),
                  eq(tradeExecutions.symbol, orderInput.symbol),
                  eq(tradeExecutions.side, oppositeDirection),
                  eq(tradeExecutions.status, 'open'),
                  eq(tradeExecutions.marketType, orderInput.marketType)
                )
              )
              .limit(1);

            if (existingOpposite) {
              await ctx.db.update(orders).set({ reduceOnly: true }).where(and(eq(orders.walletId, orderInput.walletId), eq(orders.orderId, binanceOrder.orderId)));
            } else {
              await storeNewEntry(ctx.db, {
                id: generateEntityId(),
                userId: ctx.user.id,
                walletId: orderInput.walletId,
                symbol: orderInput.symbol,
                side: intendedSide,
                entryPrice: String(targetPrice),
                limitEntryPrice: String(targetPrice),
                quantity: String(binanceOrder.origQty ?? orderInput.quantity),
                entryOrderId: binanceOrder.orderId,
                entryOrderType: 'LIMIT',
                status: 'pending',
                stopLoss: attachedStopLoss,
                takeProfit: attachedTakeProfit,
                originalStopLoss: attachedStopLoss,
                marketType: orderInput.marketType,
                openedAt: new Date(),
                leverage: futuresLeverage,
              });
            }
          }
        } else if (
          binanceOrder.status === 'FILLED'
          && !orderInput.reduceOnly
          && orderInput.marketType === 'FUTURES'
          && parseFloat(binanceOrder.executedQty ?? '0') > 0
        ) {
          // MARKET (or insta-fill) entry: insert the open tradeExecution
          // row right here. We used to leave this to handleManualOrderFill
          // in the user-stream when ORDER_TRADE_UPDATE arrived, but that
          // races against the orders-table insert above — the user-stream
          // handler does `select … from orders where orderId=…` and
          // returns early when it doesn't find the row yet, so the
          // tradeExecution row never gets inserted. The fill stays on
          // Binance with no DB representation until position-sync (30s
          // later) adopts the unknown position, leaving every MARKET
          // entry briefly invisible to the renderer + flagged as
          // "UNPROTECTED POSITION (no SL/TP)" by PositionMonitor.
          //
          // handleManualOrderFill already guards against duplicate inserts
          // via its same-side-exec check, so this is safe — whichever
          // path lands first wins, and the other no-ops.
          const intendedSide: PositionSide = orderInput.side === 'BUY' ? 'LONG' : 'SHORT';
          const oppositeDirection = intendedSide === 'LONG' ? 'SHORT' : 'LONG';
          const refPrice = (orderInput as { referencePrice?: number }).referencePrice ?? 0;
          const answeredAveragePrice = parseFloat(binanceOrder.avgPrice ?? '0');
          const candidates = [
            answeredAveragePrice,
            parseFloat(binanceOrder.price ?? '0'),
            parseFloat(orderInput.price ?? '0'),
            refPrice,
          ];
          const fillPrice = candidates.find((p) => Number.isFinite(p) && p > 0) ?? 0;
          const fillQty = parseFloat(binanceOrder.executedQty ?? binanceOrder.origQty ?? '0');

          const [existingOpposite] = await ctx.db
            .select({ id: tradeExecutions.id })
            .from(tradeExecutions)
            .where(
              and(
                eq(tradeExecutions.walletId, orderInput.walletId),
                eq(tradeExecutions.symbol, orderInput.symbol),
                eq(tradeExecutions.side, oppositeDirection),
                eq(tradeExecutions.status, 'open'),
                eq(tradeExecutions.marketType, orderInput.marketType)
              )
            )
            .limit(1);

          // Skip the insert if there's an opposite-side open exec — that
          // makes this fill a reduce against the existing position, which
          // handleManualOrderFill / handleUntrackedReduceFill in the
          // user-stream are responsible for closing.
          if (!existingOpposite && fillQty > 0) {
            // Same-side dedup against handleManualOrderFill — whichever
            // path wins the race owns the row.
            const [existingSameSide] = await ctx.db
              .select({
                id: tradeExecutions.id,
                stopLoss: tradeExecutions.stopLoss,
                takeProfit: tradeExecutions.takeProfit,
                stopLossAlgoId: tradeExecutions.stopLossAlgoId,
                stopLossOrderId: tradeExecutions.stopLossOrderId,
                takeProfitAlgoId: tradeExecutions.takeProfitAlgoId,
                takeProfitOrderId: tradeExecutions.takeProfitOrderId,
              })
              .from(tradeExecutions)
              .where(
                and(
                  eq(tradeExecutions.walletId, orderInput.walletId),
                  eq(tradeExecutions.symbol, orderInput.symbol),
                  eq(tradeExecutions.side, intendedSide),
                  eq(tradeExecutions.status, 'open'),
                  eq(tradeExecutions.marketType, orderInput.marketType)
                )
              )
              .limit(1);

            const openedByAnotherPath = existingSameSide && !sameSideOpenBeforeSubmit ? existingSameSide : undefined;
            const marketExecutionId = openedByAnotherPath?.id
              ?? (!existingSameSide && fillPrice > 0 ? generateEntityId() : undefined);

            if (marketExecutionId && !existingSameSide) {
              await storeNewEntry(ctx.db, {
                id: marketExecutionId,
                userId: ctx.user.id,
                walletId: orderInput.walletId,
                symbol: orderInput.symbol,
                side: intendedSide,
                entryPrice: String(fillPrice),
                quantity: String(fillQty),
                entryOrderId: binanceOrder.orderId,
                entryOrderType: 'MARKET',
                status: 'open',
                marketType: orderInput.marketType,
                openedAt: new Date(),
                leverage: futuresLeverage,
              });
            }

            if (existingSameSide && sameSideOpenBeforeSubmit && hasProtection) {
              protectionErrors.push(...await applyTicketProtectionToPositionAdd({
                wallet,
                positionId: existingSameSide.id,
                userId: ctx.user.id,
                symbol: orderInput.symbol,
                side: intendedSide,
                addedQuantity: fillQty,
                stopLoss: sentStopLoss,
                takeProfit: sentTakeProfit,
                protectionMode: input.protectionMode,
              }));
            }

            if (marketExecutionId) {
              if (hasProtection && openedByAnotherPath && hasProtectionOrders(openedByAnotherPath)) {
                protectionErrors.push(...listLegsUnmetByProtectionInPlace({ stopLoss: sentStopLoss, takeProfit: sentTakeProfit }, openedByAnotherPath));
              } else if (hasProtection) {
                const protection = await placeEntryProtection({
                  wallet,
                  userId: ctx.user.id,
                  symbol: orderInput.symbol,
                  side: intendedSide,
                  quantity: fillQty,
                  marketType: orderInput.marketType,
                  stopLoss: sentStopLoss,
                  takeProfit: sentTakeProfit,
                  protectionMode: input.protectionMode,
                });
                protectionErrors.push(...protection.errors);
                if (input.protectionMode === 'OCO') {
                  await linkProtectionOfNewEntry({ wallet, entry: { id: marketExecutionId, symbol: orderInput.symbol, marketType: orderInput.marketType }, stopLoss: attachedStopLoss, takeProfit: attachedTakeProfit, protection });
                }
              }

              await storeExchangeEntryFill({
                wallet,
                symbol: orderInput.symbol,
                orderId: binanceOrder.orderId,
                executionId: marketExecutionId,
                entryPriceSource: openedByAnotherPath || answeredAveragePrice > 0 ? 'EXCHANGE' : 'PLACEHOLDER',
              });
            }
          }
        }

        const openExecutions = await ctx.db.select().from(tradeExecutions)
          .where(and(
            eq(tradeExecutions.walletId, orderInput.walletId),
            eq(tradeExecutions.userId, ctx.user.id),
            eq(tradeExecutions.status, 'open'),
          ));

        return {
          orderId: binanceOrder.orderId,
          symbol: binanceOrder.symbol,
          side: binanceOrder.side,
          type: binanceOrder.type,
          status: binanceOrder.status,
          price: binanceOrder.price,
          quantity: binanceOrder.origQty,
          executedQty: binanceOrder.executedQty,
          marketType: orderInput.marketType,
          walletId: orderInput.walletId,
          openExecutions,
          protectionErrors,
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        const binanceCode = (error as { code?: number })?.code;
        const binanceMessage = (error as { message?: string })?.message;
        throw new TRPCError({
          code: typeof binanceCode === 'number' && binanceCode < 0 ? 'BAD_REQUEST' : 'INTERNAL_SERVER_ERROR',
          message: binanceMessage ?? 'Failed to create order',
          cause: error,
        });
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

          const paperOpenExecs = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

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

        const openExecutions = await ctx.db.select().from(tradeExecutions)
          .where(and(
            eq(tradeExecutions.walletId, input.walletId),
            eq(tradeExecutions.userId, ctx.user.id),
            eq(tradeExecutions.status, 'open'),
          ));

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
