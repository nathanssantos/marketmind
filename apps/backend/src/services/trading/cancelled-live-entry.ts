import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, type Wallet } from '../../db/schema';
import { guardBinanceCall } from '../binance-api-cache';
import { createBinanceFuturesClient } from '../binance-futures-client';
import { ORDER_LOOKUP_LIMIT_MS, withinTimeLimit } from '../bounded-exchange-call';
import { logger, serializeError } from '../logger';
import { handleEndedEntryOrder, hasPendingEntry } from '../user-stream/handle-ended-entry-order';

export const ENDED_ORDER_STATUSES: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED', 'REJECTED', 'FILLED']);
export const FEE_NOT_REPORTED = { commission: '0', commissionAsset: '' };

export interface CancelledLiveEntry {
  wallet: Wallet;
  symbol: string;
  orderId: string;
  signal?: AbortSignal;
}

export interface EndOfLiveEntryOrder {
  status: string;
  orderQuantity: number;
  executedQuantity: number;
  averagePrice: number;
}

export const readEndedEntryOrder = async ({ wallet, symbol, orderId }: CancelledLiveEntry): Promise<EndOfLiveEntryOrder | null> => {
  const client = createBinanceFuturesClient(wallet);
  const order = await guardBinanceCall(() => withinTimeLimit(client.getOrder({ symbol, orderId: Number(orderId) }), ORDER_LOOKUP_LIMIT_MS));
  if (!ENDED_ORDER_STATUSES.has(order.status)) {
    logger.warn({ walletId: wallet.id, symbol, orderId, status: order.status }, '[CancelledLiveEntry] Entry order still working after the cancel - row left pending');
    return null;
  }
  return {
    status: order.status,
    orderQuantity: parseFloat(String(order.origQty)),
    executedQuantity: parseFloat(String(order.executedQty)),
    averagePrice: parseFloat(String(order.avgPrice)),
  };
};

export const storeEndOfEntryOrder = async ({ wallet, orderId }: CancelledLiveEntry, { status, executedQuantity }: EndOfLiveEntryOrder): Promise<void> => {
  await db
    .update(orders)
    .set({ status, executedQty: executedQuantity.toString(), updateTime: Date.now() })
    .where(and(eq(orders.walletId, wallet.id), eq(orders.orderId, orderId)));
};

export type EndingOfAnOrder = 'CANCELLED' | 'EXECUTED_IN_PART' | 'EXECUTED';

export const endingOf = ({ status, orderQuantity, executedQuantity }: EndOfLiveEntryOrder): EndingOfAnOrder => {
  if (status === 'FILLED' || (executedQuantity > 0 && executedQuantity >= orderQuantity)) return 'EXECUTED';
  return executedQuantity > 0 ? 'EXECUTED_IN_PART' : 'CANCELLED';
};

export type CancelledEntrySettlement = 'NO_PENDING_ENTRY' | EndingOfAnOrder | 'LEFT_TO_ORDER_SYNC';

export const settleCancelledLiveEntry = async (entry: CancelledLiveEntry): Promise<CancelledEntrySettlement> => {
  const { symbol, orderId, signal } = entry;
  const walletId = entry.wallet.id;
  if (!(await hasPendingEntry(walletId, orderId))) return 'NO_PENDING_ENTRY';
  signal?.throwIfAborted();

  try {
    const ended = await readEndedEntryOrder(entry);
    if (!ended) return 'LEFT_TO_ORDER_SYNC';

    const { binanceFuturesUserStreamService } = await import('../binance-futures-user-stream');
    signal?.throwIfAborted();
    await handleEndedEntryOrder({
      ctx: binanceFuturesUserStreamService,
      walletId,
      symbol,
      orderId,
      status: ended.status,
      orderQuantity: ended.orderQuantity,
      executedQuantity: ended.executedQuantity,
      averagePrice: ended.averagePrice,
      ...FEE_NOT_REPORTED,
    });
    await storeEndOfEntryOrder(entry, ended);
    return endingOf(ended);
  } catch (error) {
    logger.warn({ walletId, symbol, orderId, error: serializeError(error) }, '[CancelledLiveEntry] What the cancelled entry executed is not known yet - row left to order sync');
    return 'LEFT_TO_ORDER_SYNC';
  }
};
