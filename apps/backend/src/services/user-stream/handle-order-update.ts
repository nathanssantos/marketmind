import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { detectExitReason, isClosingSide } from '../executions/execution-manager';
import { logHandlerAction, logHandlerError } from '../binance/binance-event-logger';
import { logger, serializeError } from '../../logging/logger';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { automaticEntryOfOrderStored } from '../trading/automatic-entry-claims';
import { takeReportOfEntryInDoubt } from '../trading/entry-in-doubt';
import { isEntryClosedAfterRefusedStop } from '../trading/automatic-entry-record';
import type { UserStreamContext, FuturesOrderUpdate } from './types';
import { followCancelledProtection } from './cancelled-protection';
import { waitForEntryMove } from './entry-move';
import { handleEndedEntryOrder } from './handle-ended-entry-order';
import { handleEntryPart } from './handle-entry-part';
import { handlePendingFill } from './handle-pending-fill';
import { handleIntendedEntryFill } from './handle-intended-entry';
import { handleUntrackedReduceFill, handleManualOrderFill } from './handle-untracked-fill';
import { handleExitFill } from './handle-exit-fill';
import { trackFill } from './fill-reports';
import { executionOfTriggeredAlgo, rememberOrderFill } from './exit-order-memory';
import { ownsLeftoverSaleReport } from './leftover-sale';
import { addFeeOfFilledOrder, nothingCounted, readFilledOrderFee, type FilledOrderFeeLookup } from './entry-fill-fee';

const ALGO_ORDER_FILL = 'ALGO_CONDITION';
const OLDEST_OPEN_ENTRY_ATTRIBUTION = 'oldest-open-entry';

export async function handleOrderUpdate(
  ctx: UserStreamContext,
  walletId: string,
  event: FuturesOrderUpdate
): Promise<void> {
  const handlerStartedAt = Date.now();
  const trackedFill = event.o.x === 'TRADE' ? trackFill(walletId, event) : undefined;
  if (trackedFill) rememberOrderFill(walletId, event);
  if (ownsLeftoverSaleReport(event)) return;

  try {
    const {
      o: {
        s: symbol,
        S: orderSide,
        X: status,
        x: execType,
        i: orderId,
        L: lastFilledPrice,
        z: executedQty,
        ap: avgPrice,
        rp: realizedProfit,
        ps: positionSide,
        n: commission,
        N: commissionAsset,
        o: orderType,
      },
    } = event;

    logHandlerAction({
      handler: 'order-update',
      walletId,
      orderId,
      action: 'received',
      extra: {
        symbol, orderSide, status, execType, orderType,
        lastFilledPrice, executedQty, avgPrice, realizedProfit, commission, positionSide,
      },
    });

    // Binance reports liquidation fills with orderType='LIQUIDATION'.
    // Without this, the fill would be misclassified as TAKE_PROFIT
    // (the SL/TP fallback in handleExitFill).
    const isLiquidation = orderType === 'LIQUIDATION';

    logger.info(
      {
        walletId,
        symbol,
        orderId,
        status,
        execType,
        positionSide,
      },
      '[FuturesUserStream] Order update received'
    );

    await automaticEntryOfOrderStored({ walletId, symbol, orderId: String(orderId), side: orderSide });
    await waitForEntryMove({ walletId, symbol, orderId: String(orderId), clientOrderId: event.o.c });
    await takeReportOfEntryInDoubt({ walletId, orderId: String(orderId), clientOrderId: event.o.c, isStillResting: status === 'NEW' });

    // EXPIRED / REJECTED have the same effect on the DB as CANCELED:
    // the order is dead, no fills will arrive. Previously only CANCELED
    // was handled, which left a pending tradeExecution + a phantom
    // order line on the chart whenever a STOP_MARKET / LIMIT order
    // expired (e.g. STOP-trigger price crossed before placement, GTX
    // post-only rejected, time-in-force expired). The renderer only
    // saw the eventual order:update with status=EXPIRED from
    // reconcileOrdersTable 30s later — but that didn't cascade to
    // the tradeExecution, so the chart line stayed visible.
    if (status === 'CANCELED' || status === 'EXPIRED' || status === 'REJECTED') {
      await handleEndedEntryOrder({
        ctx,
        walletId,
        symbol,
        orderId: String(orderId),
        status,
        orderQuantity: parseFloat(event.o.q),
        executedQuantity: parseFloat(executedQty),
        averagePrice: parseFloat(avgPrice),
        commission: '0',
        commissionAsset: '',
      });
      if (status === 'CANCELED') await followCancelledProtection({ ctx, walletId, symbol, orderId: String(orderId) });
      return;
    }

    if (execType === 'TRADE' && status === 'PARTIALLY_FILLED') {
      const {
        o: { q: origQty },
      } = event;

      const [pendingExec] = await db
        .select()
        .from(tradeExecutions)
        .where(
          and(
            eq(tradeExecutions.walletId, walletId),
            eq(tradeExecutions.symbol, symbol),
            eq(tradeExecutions.status, 'pending'),
            eq(tradeExecutions.marketType, 'FUTURES'),
            eq(tradeExecutions.entryOrderId, String(orderId))
          )
        )
        .limit(1);

      if (pendingExec) {
        await handleEntryPart({
          ctx,
          walletId,
          pendingExecutionId: pendingExec.id,
          symbol,
          orderId: String(orderId),
          orderQuantity: parseFloat(origQty),
          executedQuantity: parseFloat(executedQty),
          averagePrice: parseFloat(avgPrice || lastFilledPrice),
          lastFilledPrice: parseFloat(lastFilledPrice || avgPrice),
          commission,
          commissionAsset,
          filledAt: event.o.T,
          trackedFill,
        });
      }
      return;
    }

    if (execType === 'TRADE' && status === 'FILLED') {
      const [pendingExecution] = await db
        .select()
        .from(tradeExecutions)
        .where(
          and(
            eq(tradeExecutions.walletId, walletId),
            eq(tradeExecutions.symbol, symbol),
            eq(tradeExecutions.status, 'pending'),
            eq(tradeExecutions.marketType, 'FUTURES'),
            eq(tradeExecutions.entryOrderId, String(orderId))
          )
        )
        .limit(1);

      if (pendingExecution) {
        const executedQuantity = parseFloat(executedQty);
        await handlePendingFill({
          ctx,
          walletId,
          pendingExecutionId: pendingExecution.id,
          symbol,
          orderId: String(orderId),
          fillPrice: parseFloat(avgPrice || lastFilledPrice),
          executedQuantity,
          quantityToMerge: executedQuantity,
          quantityToProtect: executedQuantity,
          commission,
          commissionAsset,
          filledAt: event.o.T,
          trackedFill,
        });
        return;
      }

      const openExecutions = await db
        .select()
        .from(tradeExecutions)
        .where(
          and(
            eq(tradeExecutions.walletId, walletId),
            eq(tradeExecutions.symbol, symbol),
            eq(tradeExecutions.status, 'open'),
            eq(tradeExecutions.marketType, 'FUTURES')
          )
        )
        .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.createdAt), asc(tradeExecutions.id));

      const orderIdStr = String(orderId);
      const orderFeeLookup: FilledOrderFeeLookup = {
        ctx, walletId, symbol, orderId, eventCommission: commission, eventCommissionAsset: commissionAsset, filledAt: event.o.T,
      };
      // CRITICAL: use `||` not `??`. The previous chain `(field && field === id) ?? next`
      // was buggy: when `field` is set but doesn't match, the expression evaluates to
      // `false`, which `??` treats as "non-nullish" and short-circuits — never checking
      // the remaining fields. Real-world impact: a position with BOTH stopLossOrderId
      // (e.g. "100") AND takeProfitOrderId (e.g. "200") set — when TP fills with
      // orderId="200", the SL check returned false, the chain stopped, and the TP match
      // was never tested. Position stayed open in the DB even though Binance had closed it.
      // Direct equality with `||` chains correctly: null === "200" is false (skip), and
      // we don't need the `field &&` guard since equality with null/undefined is always false.
      const algoIdStr = event.o.si === undefined ? undefined : String(event.o.si);
      const isThisOrder = (storedOrderId: string | null): boolean =>
        !!storedOrderId && (storedOrderId === orderIdStr || storedOrderId === algoIdStr);
      const triggeredExecutionId = algoIdStr === undefined ? undefined : executionOfTriggeredAlgo(walletId, algoIdStr);
      const executionByOrderId = openExecutions.find(e =>
        isThisOrder(e.stopLossOrderId) ||
        isThisOrder(e.stopLossAlgoId) ||
        isThisOrder(e.takeProfitOrderId) ||
        isThisOrder(e.takeProfitAlgoId) ||
        e.id === triggeredExecutionId
      );

      const executionByEntryOrderId = openExecutions.find(e => e.entryOrderId === orderIdStr);

      const executionByExitReason = event.o.st === ALGO_ORDER_FILL && !executionByOrderId && !executionByEntryOrderId
        ? openExecutions.find(e => e.exitReason === 'STOP_LOSS' || e.exitReason === 'TAKE_PROFIT')
        : undefined;

      const executionTheFillBelongsTo = executionByOrderId ?? executionByEntryOrderId ?? executionByExitReason;
      const execution = executionTheFillBelongsTo ?? openExecutions[0];

      if (!execution) {
        const handled = await handleUntrackedReduceFill(ctx, walletId, {
          symbol, orderSide, orderId, avgPrice, lastFilledPrice, executedQty, realizedProfit, commission, commissionAsset, isLiquidation, trackedFill,
          lastFilledQuantity: parseFloat(event.o.l), filledAt: event.o.T,
        });
        if (handled) return;

        if (await isEntryClosedAfterRefusedStop({ walletId, orderId: orderIdStr, executedQuantity: parseFloat(executedQty) })) return;

        if (await handleIntendedEntryFill({ ctx, walletId, symbol, clientOrderId: event.o.c })) return;

        await handleManualOrderFill(ctx, walletId, symbol, orderSide, orderId, avgPrice, lastFilledPrice, executedQty, openExecutions.length);
        return;
      }

      if (!executionTheFillBelongsTo && openExecutions.length > 1) {
        logger.warn(
          { walletId, symbol, orderId, executionId: execution.id, openEntries: openExecutions.length, attribution: OLDEST_OPEN_ENTRY_ATTRIBUTION },
          '[FuturesUserStream] Fill matched no stored order id - attributed to the oldest open entry of the symbol'
        );
      }

      // Same `||` reasoning as above — `??` here would let a SL match wrongly suppress
      // a TP check (or vice versa) on positions with both legs set.
      let isSLOrder =
        isThisOrder(execution.stopLossOrderId) || isThisOrder(execution.stopLossAlgoId);
      let isTPOrder =
        isThisOrder(execution.takeProfitOrderId) || isThisOrder(execution.takeProfitAlgoId);
      const isAlgoTriggerFill = event.o.st === ALGO_ORDER_FILL && !isSLOrder && !isTPOrder && execution.exitReason;

      if (!isSLOrder && !isTPOrder && !isAlgoTriggerFill) {
        const rpValue = parseFloat(realizedProfit || '0');
        const isClosingOrder = isClosingSide(execution.side, orderSide);

        if (rpValue !== 0 && isClosingOrder) {
          const exitPrice = parseFloat(avgPrice || lastFilledPrice);
          const entryPrice = parseFloat(execution.entryPrice);

          const detectedExitReason = detectExitReason(execution.side, entryPrice, exitPrice);

          isSLOrder = detectedExitReason === 'STOP_LOSS';
          isTPOrder = detectedExitReason === 'TAKE_PROFIT';

          logger.warn(
            {
              executionId: execution.id,
              symbol,
              orderId,
              realizedProfit: rpValue,
              exitPrice,
              entryPrice,
              detectedExitReason,
            },
            '[FuturesUserStream] ! Detected closing order via realizedProfit fallback - ALGO_UPDATE may have been missed'
          );
        } else {
          const isEntryFill = !isClosingOrder && rpValue === 0;

          if (isEntryFill && execution.entryOrderId && execution.entryOrderId === orderIdStr) {
            // Previously this branch returned without doing anything,
            // but createOrder may have inserted the exec with a
            // placeholder entry_price (when Binance's submit response
            // had avgPrice=0). The WS ORDER_TRADE_UPDATE that arrives
            // here carries the AUTHORITATIVE avgPrice + cumulative
            // commission for the order. Use it to overwrite the
            // placeholder so position-sync / orphan-close downstream
            // computes correct PnL.
            const wsAvgPrice = parseFloat(avgPrice || lastFilledPrice || '0');
            const dbEntryPrice = parseFloat(execution.entryPrice ?? '0');
            const priceDelta = Math.abs(wsAvgPrice - dbEntryPrice);
            const needsCorrection = wsAvgPrice > 0 && (dbEntryPrice <= 0 || priceDelta / dbEntryPrice > 0.0001);
            if (needsCorrection) {
              const [withEntryPrice] = await db.update(tradeExecutions).set({
                entryPrice: wsAvgPrice.toString(),
                updatedAt: new Date(),
              }).where(eq(tradeExecutions.id, execution.id)).returning();
              if (withEntryPrice) broadcastStoredExecution(withEntryPrice);
              logger.info(
                { executionId: execution.id, orderId, oldEntry: dbEntryPrice, newEntry: wsAvgPrice, deltaPct: ((priceDelta / dbEntryPrice) * 100).toFixed(3) },
                '[FuturesUserStream] Corrected entry price for tracked exec from WS avgPrice',
              );
              const { amount: entryFee, asset } = await readFilledOrderFee(orderFeeLookup);
              if (entryFee > 0) {
                const [withEntryFee] = await db
                  .update(tradeExecutions)
                  .set({ entryFee: entryFee.toString(), commissionAsset: asset, updatedAt: new Date() })
                  .where(and(eq(tradeExecutions.id, execution.id), eq(tradeExecutions.status, 'open')))
                  .returning();
                if (withEntryFee) broadcastStoredExecution(withEntryFee);
              }
            } else {
              logger.info({ executionId: execution.id, orderId }, '[FuturesUserStream] Entry fill for already-tracked manual execution - within tolerance, skipping');
            }
            return;
          }

          if (isEntryFill) {
            const recentKey = `${walletId}:${symbol}`;
            const recentAlgoTime = ctx.recentAlgoEntrySymbols.get(recentKey);
            if (recentAlgoTime && Date.now() - recentAlgoTime < 10000) {
              ctx.recentAlgoEntrySymbols.delete(recentKey);
              await ctx.withPyramidLock(walletId, symbol, async () => {
                await ctx.syncPositionFromExchange(walletId, symbol, execution.id, 'Synced position from exchange (algo entry fill followup)', { protectionResize: 'ON_QUANTITY_CHANGE' });
              });
              return;
            }

            await ctx.withPyramidLock(walletId, symbol, async () => {
              const fillPrice = parseFloat(avgPrice || lastFilledPrice);
              const fillQty = parseFloat(executedQty || '0');
              await ctx.mergeIntoExistingPosition(walletId, symbol, execution.id, fillQty, fillPrice, undefined, 'Pyramided into existing position', { trackedFill });
            });
            await addFeeOfFilledOrder(orderFeeLookup, execution.id, nothingCounted(symbol));
            return;
          }

          logger.warn(
            { walletId, symbol, orderId, executionId: execution.id },
            '[FuturesUserStream] Order not recognized as SL or TP'
          );
          return;
        }
      }

      await handleExitFill(ctx, walletId, execution, symbol, orderId, avgPrice, lastFilledPrice, executedQty, commission, !!isSLOrder, !!isTPOrder, !!isAlgoTriggerFill, isLiquidation, {
        trackedFill,
        fromOwnProtectionOrder: !!executionByOrderId,
        lastFilledQuantity: parseFloat(event.o.l),
        commissionAsset,
        filledAt: event.o.T,
        otherEntriesOnSide: openExecutions.filter((e) => e.id !== execution.id && e.side === execution.side),
      });
    }
    logHandlerAction({
      handler: 'order-update',
      walletId,
      orderId: event.o.i,
      action: 'completed',
      latencyMs: Date.now() - handlerStartedAt,
    });
  } catch (error) {
    logger.error(
      {
        walletId,
        error: serializeError(error),
      },
      '[FuturesUserStream] Error handling order update'
    );
    logHandlerError('order-update', walletId, error, { orderId: event.o.i, latencyMs: Date.now() - handlerStartedAt });
  }
}
