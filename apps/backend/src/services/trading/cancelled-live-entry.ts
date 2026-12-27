import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, type Wallet } from '../../db/schema';
import { guardBinanceCall } from '../binance-api-cache';
import { createBinanceFuturesClient } from '../binance-futures-client';
import { logger, serializeError } from '../logger';
import { handleEndedEntryOrder, hasPendingEntry } from '../user-stream/handle-ended-entry-order';

const ENDED_ORDER_STATUSES: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED', 'REJECTED', 'FILLED']);
const FEE_NOT_REPORTED = { commission: '0', commissionAsset: '' };

export interface CancelledLiveEntry {
  wallet: Wallet;
  symbol: string;
  orderId: string;
  signal?: AbortSignal;
}

export type CancelledEntrySettlement = 'NO_PENDING_ENTRY' | 'SETTLED' | 'LEFT_TO_ORDER_SYNC';

export const settleCancelledLiveEntry = async ({ wallet, symbol, orderId, signal }: CancelledLiveEntry): Promise<CancelledEntrySettlement> => {
  const walletId = wallet.id;
  if (!(await hasPendingEntry(walletId, orderId))) return 'NO_PENDING_ENTRY';
  signal?.throwIfAborted();

  try {
    const client = createBinanceFuturesClient(wallet);
    const order = await guardBinanceCall(() => client.getOrder({ symbol, orderId: Number(orderId) }));
    if (!ENDED_ORDER_STATUSES.has(order.status)) {
      logger.warn({ walletId, symbol, orderId, status: order.status }, '[CancelledLiveEntry] Entry order still working after the cancel - row left pending');
      return 'LEFT_TO_ORDER_SYNC';
    }

    const { binanceFuturesUserStreamService } = await import('../binance-futures-user-stream');
    signal?.throwIfAborted();
    await handleEndedEntryOrder({
      ctx: binanceFuturesUserStreamService,
      walletId,
      symbol,
      orderId,
      orderQuantity: parseFloat(String(order.origQty)),
      executedQuantity: parseFloat(String(order.executedQty)),
      averagePrice: parseFloat(String(order.avgPrice)),
      ...FEE_NOT_REPORTED,
    });
    await db
      .update(orders)
      .set({ status: order.status, executedQty: String(order.executedQty), updateTime: Date.now() })
      .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)));
    return 'SETTLED';
  } catch (error) {
    logger.warn({ walletId, symbol, orderId, error: serializeError(error) }, '[CancelledLiveEntry] What the cancelled entry executed is not known yet - row left to order sync');
    return 'LEFT_TO_ORDER_SYNC';
  }
};
