import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { orders, type TradeExecution } from '../../db/schema';
import { PENDING_GRACE_PERIOD_MS } from '../../constants/timing';
import type { StaleOrderRow } from './order-sync-conditional-orders';

export const readSettledOrdersOfPendingEntries = async ({ walletId, pendingExecutions, activeOrderIds }: {
  walletId: string;
  pendingExecutions: readonly TradeExecution[];
  activeOrderIds: ReadonlySet<string>;
}): Promise<StaleOrderRow[]> => {
  const oldestPlacementLeftAlone = Date.now() - PENDING_GRACE_PERIOD_MS;
  const entryOrderIds = pendingExecutions.flatMap(({ entryOrderId, createdAt }) =>
    entryOrderId && !activeOrderIds.has(entryOrderId) && createdAt.getTime() < oldestPlacementLeftAlone ? [entryOrderId] : []);
  if (entryOrderIds.length === 0) return [];

  return db
    .select({ orderId: orders.orderId, symbol: orders.symbol, type: orders.type })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), inArray(orders.orderId, entryOrderIds)));
};
