import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders } from '../../db/schema';
import { collectTicketOrderIds, OPEN_ORDER_ROW_STATUS } from '../order-sync/order-sync-matching';

export const readTicketOrderIds = async (walletId: string): Promise<Set<string>> => {
  const walletOpenOrderRows = await db
    .select({ orderId: orders.orderId, type: orders.type, status: orders.status })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.status, OPEN_ORDER_ROW_STATUS)));
  return collectTicketOrderIds(walletOpenOrderRows);
};
