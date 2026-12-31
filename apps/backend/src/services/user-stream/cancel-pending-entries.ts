import type { USDMClient } from 'binance';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { futuresExecutionsOfSymbol } from '../executions/futures-executions';
import { withWriteLock } from '../executions/write-op-mutex';
import { openPendingEntryOfFilledAlgoOrder } from '../order-sync/order-sync-conditional-orders';
import { settleCancelledLiveEntry } from '../trading/cancelled-live-entry';
import { readOpenOrdersByOrigin } from './app-placed-orders';
import { cancelStoredProtectionOrders } from './orders-after-close';
import { cancelPendingEntryOrder } from './pending-entry-order-cancel';
import { PendingEntryRechecks, type PendingEntryRecheck } from './pending-entry-rechecks';
import { readHoldingOf } from './symbol-held';
import type { UserStreamContext } from './types';

interface PendingEntryCancelContext extends Pick<UserStreamContext, 'getCachedWallet'> {
  connections: ReadonlyMap<string, { apiClient: USDMClient }>;
}

interface ClosedPosition {
  apiClient: USDMClient;
  walletId: string;
  symbol: string;
  closedExecutionId: string;
  wallet: Wallet | null;
}

const CONDITIONAL_ENTRY_TYPES: ReadonlySet<string | null> = new Set(['STOP_MARKET', 'TAKE_PROFIT_MARKET']);

const pendingEntryRechecks = new PendingEntryRechecks();

const cancelEntryStillHoldingItsOrder = ({ id, entryOrderId }: TradeExecution): Promise<{ id: string }[]> =>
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

const settleCancelledRestingEntry = async ({ apiClient, symbol, wallet }: ClosedPosition, executionId: string, orderId: string): Promise<void> => {
  if (wallet) await settleCancelledLiveEntry({ wallet, symbol, orderId });
  const [settled] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (settled?.status === 'cancelled') await cancelStoredProtectionOrders(apiClient, settled);
};

const cancelOrderOfEntry = async (position: ClosedPosition, pending: TradeExecution, orderId: string): Promise<'ENTRY_LEFT_TO_CANCEL' | 'NOTHING_LEFT_TO_CANCEL'> => {
  const { apiClient, walletId, symbol, closedExecutionId } = position;
  const isConditional = CONDITIONAL_ENTRY_TYPES.has(pending.entryOrderType);
  const cancel = await cancelPendingEntryOrder({ apiClient, walletId, symbol, orderId, isConditional });
  if (cancel.outcome === 'ALREADY_TRIGGERED' && cancel.fill && await openPendingEntryOfFilledAlgoOrder(cancel.fill)) return 'NOTHING_LEFT_TO_CANCEL';
  if (cancel.outcome !== 'CANCELLED') {
    logger.warn(
      { walletId, symbol, executionId: pending.id, entryOrderId: orderId, closedExecutionId },
      '[FuturesUserStream] Pending entry order not cancelled - execution left pending'
    );
    return 'NOTHING_LEFT_TO_CANCEL';
  }
  logger.info({ walletId, symbol, entryOrderId: orderId, isAlgoEntry: isConditional }, '[FuturesUserStream] Cancelled pending entry order');
  if (isConditional) return 'ENTRY_LEFT_TO_CANCEL';

  await settleCancelledRestingEntry(position, pending.id, orderId);
  return 'NOTHING_LEFT_TO_CANCEL';
};

const cancelStoredEntry = async ({ apiClient, walletId, symbol, closedExecutionId }: ClosedPosition, pending: TradeExecution): Promise<void> => {
  const { id: executionId, entryOrderId } = pending;
  if (!entryOrderId) {
    logger.warn({ walletId, symbol, executionId, closedExecutionId }, '[FuturesUserStream] Pending entry of a live wallet had no order id when the position closed');
  }
  const cancelledEntries = entryOrderId
    ? await cancelEntryStillHoldingItsOrder(pending)
    : await withWriteLock(walletId, symbol, () => cancelEntryStillHoldingItsOrder(pending));
  if (cancelledEntries.length === 0) {
    logger.warn(
      { walletId, symbol, executionId, entryOrderId, closedExecutionId },
      '[FuturesUserStream] Entry is no longer pending with the same order - left as it is'
    );
    return;
  }

  await cancelStoredProtectionOrders(apiClient, pending);

  logger.info({ walletId, symbol, executionId, closedExecutionId }, '[FuturesUserStream] Cancelled pending entry execution after position close');
};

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
      .where(futuresExecutionsOfSymbol({ walletId, symbol, status: 'pending' }));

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

    const wallet = await ctx.getCachedWallet(walletId);
    const openOrders = await readOpenOrdersByOrigin(apiClient, symbol);

    if (!openOrders) {
      logger.warn({ walletId, symbol, closedExecutionId }, '[FuturesUserStream] Open orders of the symbol not read - pending entries left in place');
      return;
    }

    const orderIdsPlacedOutsideTheApp = new Set(openOrders.placedOutsideTheApp.map((order) => order.orderId));
    const position: ClosedPosition = { apiClient, walletId, symbol, closedExecutionId, wallet };

    for (const pending of pendingEntries) {
      const { entryOrderId } = pending;
      if (entryOrderId && orderIdsPlacedOutsideTheApp.has(entryOrderId)) continue;
      if (entryOrderId && await cancelOrderOfEntry(position, pending, entryOrderId) === 'NOTHING_LEFT_TO_CANCEL') continue;
      await cancelStoredEntry(position, pending);
    }
  } catch (error) {
    logger.error(
      { walletId, symbol, closedExecutionId, error: serializeError(error) },
      '[FuturesUserStream] Failed to cancel pending entry orders'
    );
  }
}
