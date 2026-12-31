import type { USDMClient } from 'binance';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, wallets } from '../../db/schema';
import { logHandlerAction } from '../binance/binance-event-logger';
import { isSideStillFlat } from '../position-sync/entry-on-the-exchange';
import { logger, serializeError } from '../../logging/logger';
import { closeExecutionAndBroadcast } from '../wallets/wallet-broadcast';
import { getWebSocketService } from '../websocket';
import { withWriteLock } from '../executions/write-op-mutex';
import { openPendingEntryOfFilledAlgoOrder } from '../order-sync/order-sync-conditional-orders';
import { applyTransferDelta } from '../wallet-balance';
import { isTransferReason } from '../../constants/income-types';

// Tolerance for considering a Binance position-update to be a real
// change vs noise. Same thresholds position-sync uses.
const QTY_TOLERANCE = 0.00001;
const PRICE_TOLERANCE = 0.01;
// Grace window for ACCOUNT_UPDATE pa=0 to let the matching ORDER_TRADE_UPDATE
// arrive and handleExitFill write the canonical exit data. 3s is generous
// enough for any reasonable WS arrival jitter, short enough that the
// fallback fires before the 30s periodic position-sync would notice.
const FLAT_CLOSE_GRACE_MS = 3000;
import type {
  UserStreamContext,
  FuturesAccountUpdate,
  FuturesMarginCall,
  FuturesAccountConfigUpdate,
  FuturesConditionalOrderReject,
} from './types';
import { resolveOrphanedExecutionExit } from '../executions/orphaned-execution-exit';
import { readOpenOrdersByOrigin } from './app-placed-orders';
import { cancelStoredProtectionOrders } from './orders-after-close';
import { endConditionalOrder } from './ended-order';
import { rememberPositionReports } from './fill-reports';
import { rememberStoredSizeBeforeReport } from './exit-order-memory';
import { cancelPendingEntryOrder } from './pending-entry-order-cancel';
import { PendingEntryRechecks, type PendingEntryRecheck } from './pending-entry-rechecks';
import { readHoldingOf } from './symbol-held';
import { settleCancelledLiveEntry } from '../trading/cancelled-live-entry';
import {
  announceEntryNotFilled,
  announceRefusedConditionalOrder,
  announceRefusedLeg,
  findOpenTradeHoldingOrder,
  hasTradeJustClosed,
} from './refused-order-notice';

export async function handleAccountUpdate(
  ctx: UserStreamContext,
  walletId: string,
  event: FuturesAccountUpdate
): Promise<void> {
  try {
    rememberPositionReports(walletId, event);

    const { E: eventTime, a: accountData } = event;
    const { m: reason, B: balances, P: positionUpdates } = accountData;

    logger.info(
      {
        walletId,
        reason,
        balanceCount: balances.length,
        positionCount: positionUpdates.length,
      },
      '[FuturesUserStream] Account update received'
    );
    logHandlerAction({
      handler: 'account-update',
      walletId,
      action: 'received',
      extra: { reason, balanceCount: balances.length, positionCount: positionUpdates.length },
    });

    const usdtBalance = balances.find((b) => b.a === 'USDT');
    const wallet = usdtBalance ? await ctx.getCachedWallet(walletId) : null;

    if (usdtBalance && wallet) {
      const newBalance = parseFloat(usdtBalance.wb);
      const previousBalance = wallet.currentBalance ? parseFloat(wallet.currentBalance) : 0;
      const delta = newBalance - previousBalance;

      ctx.invalidateWalletCache(walletId);

      if (isTransferReason(reason) && delta !== 0) {
        await applyTransferDelta({
          walletId,
          userId: wallet.userId,
          asset: 'USDT',
          deltaAmount: delta,
          eventTime: eventTime ?? Date.now(),
          reason,
          newBalance,
        });
      } else {
        await db
          .update(wallets)
          .set({
            currentBalance: newBalance.toString(),
            totalWalletBalance: newBalance.toString(),
            updatedAt: new Date(),
          })
          .where(eq(wallets.id, walletId));

        logger.trace(
          { walletId, newBalance, reason },
          '[FuturesUserStream] Wallet balance synced from account update'
        );
      }
    }

    const wsService = getWebSocketService();
    if (wsService) {
      wsService.emitWalletUpdate(walletId, { reason, balances, positions: positionUpdates });
    }

    // Position drift sync: ACCOUNT_UPDATE carries the live qty/entryPrice
    // for every position that changed. Loop and reconcile against our
    // tradeExecutions table — covers manual pyramid / manual close /
    // reduce-only fills done outside MarketMind that handleOrderUpdate
    // can't classify (those don't get an ORDER_TRADE_UPDATE). Without
    // this sync, DB drifts and only resolves on the periodic
    // positionSyncService run (30s).
    if (positionUpdates.length > 0 && !!ctx.connections.get(walletId)) {
      await syncPositionsFromAccountUpdate(ctx, walletId, positionUpdates, event.T);
    }
  } catch (error) {
    logger.error(
      {
        walletId,
        error: serializeError(error),
      },
      '[FuturesUserStream] Error handling account update'
    );
  }
}

/**
 * Reconcile open tradeExecutions against the live position state from
 * a Binance ACCOUNT_UPDATE event. For each Binance position:
 *
 *   - `pa === 0` (flat) AND we have an open exec for the symbol →
 *     route through `closeExecutionAndBroadcast` so the renderer's
 *     close cascade fires. Without this, manual closes done via
 *     Binance's UI leave the exec open in our DB until the periodic
 *     position-sync run picks them up.
 *
 *   - `pa` or `ep` drift beyond tolerance → patch the exec quantity /
 *     entryPrice and emit `position:update`. Catches manual pyramid,
 *     reduce-only fills outside MarketMind.
 *
 * The function is idempotent — concurrent ACCOUNT_UPDATEs within ms of
 * each other reach the same end state because the close path uses a
 * status-guarded UPDATE and the patch path applies tolerances.
 */
async function syncPositionsFromAccountUpdate(
  ctx: UserStreamContext,
  walletId: string,
  positionUpdates: FuturesAccountUpdate['a']['P'],
  reportTime: number,
): Promise<void> {
  const wsService = getWebSocketService();

  for (const pos of positionUpdates) {
    try {
      const symbol = pos.s;
      const exchangeQty = parseFloat(pos.pa);
      const exchangeAbsQty = Math.abs(exchangeQty);
      const exchangeEntryPrice = parseFloat(pos.ep);

      // Determine the side we'd be looking up for this symbol's open
      // exec. Binance's one-way mode reports ps='BOTH'; hedge mode
      // reports 'LONG' / 'SHORT'. We support one-way mode primarily,
      // so use the sign of `pa` as the canonical side. If the exec
      // is flat (pa=0), we don't know which side closed — query for
      // ANY open exec on this symbol.
      const closingSide = exchangeQty === 0
        ? null
        : (exchangeQty > 0 ? 'LONG' : 'SHORT');

      const openExecs = await db
        .select()
        .from(tradeExecutions)
        .where(
          and(
            eq(tradeExecutions.walletId, walletId),
            eq(tradeExecutions.symbol, symbol),
            eq(tradeExecutions.status, 'open'),
            eq(tradeExecutions.marketType, 'FUTURES'),
          ),
        );

      if (openExecs.length === 0) {
        // No DB exec to reconcile. If exchange has a position we
        // didn't track, position-sync's "unknownPositions" path will
        // handle it on the next run — out of scope here.
        continue;
      }

      // Flat on exchange — the matching `ORDER_TRADE_UPDATE` x=TRADE
      // event almost always arrives in the same WS burst with the real
      // exit price, fees, and realized PnL. We defer the close here
      // for a short grace window so `handleExitFill` gets first crack
      // at it. Closing immediately on ACCOUNT_UPDATE pa=0 used to win
      // the race against handleExitFill (each runs async via `void`),
      // setting `exitPrice=null pnl=0 exitReason='EXCHANGE_FLAT'`. By
      // the time handleExitFill's `UPDATE WHERE status='open'` runs,
      // the row's already status='closed' → 0 rows returned → early
      // return → the real pnl / exitPrice / income-sync side effects
      // never happen. After the grace window, if the exec is still
      // open (no ORDER_TRADE_UPDATE arrived — manual close via Binance
      // UI without a tracked order, liquidation we missed, etc.), the
      // fallback closeExecutionAndBroadcast runs as the safety net.
      if (exchangeAbsQty === 0) {
        for (const exec of openExecs) {
          const execId = exec.id;
          setTimeout(() => {
            void (async () => {
              try {
                const [stillOpen] = await db
                  .select()
                  .from(tradeExecutions)
                  .where(and(eq(tradeExecutions.id, execId), eq(tradeExecutions.status, 'open')))
                  .limit(1);
                if (!stillOpen) return;
                const apiClient = ctx.connections.get(walletId)?.apiClient;
                const exit = apiClient ? await resolveOrphanedExecutionExit(apiClient, stillOpen) : null;
                if (!apiClient || !(await isSideStillFlat(apiClient, stillOpen))) {
                  logger.info(
                    { walletId, executionId: execId, symbol },
                    '[FuturesUserStream] Position held again or not read — the flat-close timer leaves the trade open',
                  );
                  return;
                }
                const { closed } = await closeExecutionAndBroadcast(stillOpen, {
                  exitReason: 'EXCHANGE_FLAT',
                  exitSource: 'EXCHANGE_SYNC',
                  ...(exit && exit.exitPrice > 0
                    ? { exitPrice: exit.exitPrice, pnl: exit.pnl, pnlPercent: exit.pnlPercent, fees: exit.totalFees, entryFee: exit.entryFee, exitFee: exit.exitFee }
                    : { exitPrice: null, pnl: 0, pnlPercent: 0 }),
                }, { exchangeReportsBalance: true, onlyIfSizeAndEntryAreAsRead: true });
                if (!closed) {
                  logger.info(
                    { walletId, executionId: execId, symbol },
                    '[FuturesUserStream] Trade closed or changed since it was read — the flat-close timer leaves it as it is',
                  );
                  return;
                }
                void cancelStoredProtectionOrders(apiClient, stillOpen);
                logger.warn(
                  { walletId, executionId: execId, symbol },
                  '[FuturesUserStream] ACCOUNT_UPDATE flat-close fallback fired — no ORDER_TRADE_UPDATE arrived for this close',
                );
              } catch (err) {
                logger.error(
                  { walletId, executionId: execId, error: serializeError(err) },
                  '[FuturesUserStream] Deferred flat-close fallback failed',
                );
              }
            })();
          }, FLAT_CLOSE_GRACE_MS);
        }
        continue;
      }

      // Non-zero on exchange — find the open exec matching the side
      // and reconcile qty/entryPrice if drift exceeds tolerance.
      const [matchingExec, ...otherExecsOnSide] = openExecs.filter((e) => e.side === closingSide);
      if (!matchingExec) continue;
      const isTheOnlyEntry = otherExecsOnSide.length === 0;

      const dbQty = parseFloat(matchingExec.quantity);
      const dbEntryPrice = parseFloat(matchingExec.entryPrice);
      const dbBep = matchingExec.breakevenPrice ? parseFloat(matchingExec.breakevenPrice) : null;
      const exchangeBep = pos.bep ? parseFloat(pos.bep) : null;
      const qtyChanged = isTheOnlyEntry && Math.abs(dbQty - exchangeAbsQty) > QTY_TOLERANCE;
      const priceChanged = isTheOnlyEntry && Math.abs(dbEntryPrice - exchangeEntryPrice) > PRICE_TOLERANCE;
      const bepChanged = exchangeBep !== null && exchangeBep > 0
        && (dbBep === null || Math.abs(dbBep - exchangeBep) > PRICE_TOLERANCE);

      if (!qtyChanged && !priceChanged && !bepChanged) continue;

      if (qtyChanged) rememberStoredSizeBeforeReport({ executionId: matchingExec.id, reportTime, storedQuantity: dbQty });

      const updated = await db
        .update(tradeExecutions)
        .set({
          ...(qtyChanged ? { quantity: exchangeAbsQty.toString() } : {}),
          ...(priceChanged ? { entryPrice: exchangeEntryPrice.toString() } : {}),
          ...(bepChanged && exchangeBep !== null ? { breakevenPrice: exchangeBep.toString() } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(tradeExecutions.id, matchingExec.id),
            eq(tradeExecutions.status, 'open'),
          ),
        )
        .returning();

      logger.info(
        {
          walletId,
          symbol,
          executionId: matchingExec.id,
          dbQty,
          exchangeQty: exchangeAbsQty,
          dbEntryPrice,
          exchangeEntryPrice,
          qtyChanged,
          priceChanged,
        },
        '[FuturesUserStream] Reconciled exec qty/entryPrice from ACCOUNT_UPDATE',
      );

      const [reconciled] = updated;
      if (!reconciled) continue;

      wsService?.emitPositionUpdate(walletId, reconciled);

      const sizeIncreased = qtyChanged && exchangeAbsQty > dbQty;
      const hasProtection = reconciled.stopLoss ?? reconciled.takeProfit;
      if (sizeIncreased && hasProtection) ctx.scheduleDebouncedSlTpUpdate(reconciled.id, walletId, symbol, { sizeIncreased });
    } catch (err) {
      logger.error(
        { walletId, symbol: pos.s, error: serializeError(err) },
        '[FuturesUserStream] Failed to sync position from ACCOUNT_UPDATE',
      );
    }
  }
}

export async function handleMarginCall(
  _ctx: UserStreamContext,
  walletId: string,
  event: FuturesMarginCall
): Promise<void> {
  try {
    const { cw: crossWalletBalance, p: positionsAtRisk } = event;

    logger.warn(
      {
        walletId,
        crossWalletBalance,
        positionsAtRiskCount: positionsAtRisk.length,
      },
      '[FuturesUserStream] ! MARGIN CALL received'
    );

    const wsService = getWebSocketService();
    if (wsService) {
      for (const pos of positionsAtRisk) {
        wsService.emitRiskAlert(walletId, {
          type: 'LIQUIDATION_RISK',
          level: 'critical',
          positionId: undefined,
          symbol: pos.s,
          message: `Margin call: ${pos.s} at risk. Maintenance margin: ${pos.mm}, Mark price: ${pos.mp}`,
          data: {
            symbol: pos.s,
            positionSide: pos.ps,
            positionAmount: pos.pa,
            marginType: pos.mt,
            isolatedWallet: pos.iw,
            markPrice: pos.mp,
            unrealizedPnl: pos.up,
            maintenanceMargin: pos.mm,
          },
          timestamp: Date.now(),
        });
      }
    }
  } catch (error) {
    logger.error(
      {
        walletId,
        error: serializeError(error),
      },
      '[FuturesUserStream] Error handling margin call'
    );
  }
}

export function handleConfigUpdate(
  _ctx: UserStreamContext,
  walletId: string,
  event: FuturesAccountConfigUpdate
): void {
  if (event.ac) {
    const newLeverage = event.ac.l;
    const symbol = event.ac.s;
    logger.info(
      { walletId, symbol, leverage: newLeverage },
      '[FuturesUserStream] Leverage updated'
    );

    void db.update(tradeExecutions)
      .set({ leverage: newLeverage })
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES')
        )
      )
      .returning()
      .then((updatedRows) => {
        logger.info({ walletId, symbol, newLeverage, rowsUpdated: updatedRows.length }, '[FuturesUserStream] Updated leverage on open executions');
        const wsService = getWebSocketService();
        if (wsService) {
          for (const row of updatedRows) {
            wsService.emitPositionUpdate(walletId, row);
          }
        }
      })
      .catch((err) => {
        logger.error({ walletId, symbol, error: serializeError(err) }, '[FuturesUserStream] Failed to update leverage on open executions');
      });
  }

  if (event.ai) {
    logger.info(
      {
        walletId,
        multiAssetMode: event.ai.j,
      },
      '[FuturesUserStream] Multi-asset mode updated'
    );
  }
}

export async function handleConditionalOrderReject(
  _ctx: UserStreamContext,
  walletId: string,
  event: FuturesConditionalOrderReject
): Promise<void> {
  const { s: symbol, i, r: reason } = event.or;
  const orderId = String(i);

  try {
    const cancelledEntry = await endConditionalOrder({ walletId, orderId, status: 'REJECTED', executedQuantity: 0 });
    if (cancelledEntry) {
      logger.warn(
        { walletId, symbol, orderId, reason },
        '[FuturesUserStream] Entry conditional order rejected — pending execution cancelled'
      );
      announceEntryNotFilled({ walletId, symbol, side: cancelledEntry.side, orderId, outcome: 'REJECTED' });
      return;
    }
  } catch (error) {
    logger.error({ walletId, orderId, error: serializeError(error) }, '[FuturesUserStream] Error checking entry execution for conditional reject');
  }

  logger.error({ walletId, symbol, orderId, reason }, '[FuturesUserStream] ! CRITICAL: Conditional order was REJECTED');

  try {
    const holder = await findOpenTradeHoldingOrder({ walletId, symbol, orderId });
    if (holder) {
      const { execution, field } = holder;
      announceRefusedLeg({ walletId, execution, field, orderId, reason });
      logger.error(
        { executionId: execution.id, symbol, orderId, reason, field },
        '[FuturesUserStream] ! CRITICAL: Position protection order REJECTED'
      );
      return;
    }

    if (await hasTradeJustClosed(walletId, symbol)) return;
    announceRefusedConditionalOrder({ walletId, symbol, orderId, reason });
  } catch (error) {
    logger.error(
      { walletId, orderId, error: serializeError(error) },
      '[FuturesUserStream] Error handling conditional order reject'
    );
  }
}

const cancelEntryStillHoldingItsOrder = ({ id, entryOrderId }: typeof tradeExecutions.$inferSelect): Promise<{ id: string }[]> =>
  db
    .update(tradeExecutions)
    .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.id, id),
        eq(tradeExecutions.status, 'pending'),
        entryOrderId ? eq(tradeExecutions.entryOrderId, entryOrderId) : isNull(tradeExecutions.entryOrderId)
      )
    )
    .returning({ id: tradeExecutions.id });

interface PendingEntryCancelContext extends Pick<UserStreamContext, 'getCachedWallet'> {
  connections: ReadonlyMap<string, { apiClient: USDMClient }>;
}

const pendingEntryRechecks = new PendingEntryRechecks();

export async function cancelPendingEntryOrders(
  ctx: PendingEntryCancelContext,
  walletId: string,
  symbol: string,
  closedExecutionId: string,
  recheck?: PendingEntryRecheck
): Promise<void> {
  try {
    const storedPendingEntries = await db
      .select()
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.status, 'pending'),
          eq(tradeExecutions.marketType, 'FUTURES')
        )
      );

    const pendingEntries = recheck ? storedPendingEntries.filter(({ id }) => recheck.entryIds.has(id)) : storedPendingEntries;
    if (pendingEntries.length === 0) {
      logger.trace({ walletId, symbol, closedExecutionId }, '[FuturesUserStream] No pending entries to cancel after close');
      return;
    }

    const apiClient = ctx.connections.get(walletId)?.apiClient;
    if (!apiClient) return;
    const holding = await readHoldingOf({ apiClient, walletId, symbol });
    if (holding !== 'FLAT') {
      if (holding !== 'OPEN_TRADE') {
        pendingEntryRechecks.schedule({
          walletId,
          symbol,
          entryIds: new Set(pendingEntries.map(({ id }) => id)),
          previous: recheck,
          run: (next) => cancelPendingEntryOrders(ctx, walletId, symbol, closedExecutionId, next),
        });
      }
      logger.info({ walletId, symbol, closedExecutionId, holding, pending: pendingEntries.length }, '[FuturesUserStream] The symbol may still be held after a close - pending entries left in place');
      return;
    }

    const walletRow = await ctx.getCachedWallet(walletId);
    const openOrders = await readOpenOrdersByOrigin(apiClient, symbol);

    if (!openOrders) {
      logger.warn({ walletId, symbol, closedExecutionId }, '[FuturesUserStream] Open orders of the symbol not read - pending entries left in place');
      return;
    }

    const orderIdsPlacedOutsideTheApp = new Set(openOrders.placedOutsideTheApp.map((order) => order.orderId));

    for (const pending of pendingEntries) {
      if (pending.entryOrderId && orderIdsPlacedOutsideTheApp.has(pending.entryOrderId)) continue;
      if (pending.entryOrderId) {
        const entryOrderType = pending.entryOrderType;
        const isAlgoEntry = entryOrderType === 'STOP_MARKET' || entryOrderType === 'TAKE_PROFIT_MARKET';
        const cancel = await cancelPendingEntryOrder({ apiClient, walletId, symbol, orderId: pending.entryOrderId, isConditional: isAlgoEntry });
        if (cancel.outcome === 'ALREADY_TRIGGERED' && cancel.fill && await openPendingEntryOfFilledAlgoOrder(cancel.fill)) continue;
        if (cancel.outcome !== 'CANCELLED') {
          logger.warn(
            { walletId, symbol, executionId: pending.id, entryOrderId: pending.entryOrderId, closedExecutionId },
            '[FuturesUserStream] Pending entry order not cancelled - execution left pending'
          );
          continue;
        }
        logger.info({ walletId, symbol, entryOrderId: pending.entryOrderId, isAlgoEntry }, '[FuturesUserStream] Cancelled pending entry order');

        if (!isAlgoEntry) {
          if (walletRow) await settleCancelledLiveEntry({ wallet: walletRow, symbol, orderId: pending.entryOrderId });
          const [settled] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, pending.id)).limit(1);
          if (settled?.status === 'cancelled') await cancelStoredProtectionOrders(apiClient, settled);
          continue;
        }
      }

      if (!pending.entryOrderId) {
        logger.warn({ walletId, symbol, executionId: pending.id, closedExecutionId }, '[FuturesUserStream] Pending entry of a live wallet had no order id when the position closed');
      }
      const cancelledEntries = pending.entryOrderId
        ? await cancelEntryStillHoldingItsOrder(pending)
        : await withWriteLock(walletId, symbol, () => cancelEntryStillHoldingItsOrder(pending));
      if (cancelledEntries.length === 0) {
        logger.warn(
          { walletId, symbol, executionId: pending.id, entryOrderId: pending.entryOrderId, closedExecutionId },
          '[FuturesUserStream] Entry is no longer pending with the same order - left as it is'
        );
        continue;
      }

      await cancelStoredProtectionOrders(apiClient, pending);

      logger.info({ walletId, symbol, executionId: pending.id, closedExecutionId }, '[FuturesUserStream] Cancelled pending entry execution after position close');
    }
  } catch (error) {
    logger.error(
      { walletId, symbol, closedExecutionId, error: serializeError(error) },
      '[FuturesUserStream] Failed to cancel pending entry orders'
    );
  }
}
