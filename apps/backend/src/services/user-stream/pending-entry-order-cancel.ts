import type { USDMClient } from 'binance';
import { guardBinanceCall } from '../binance-api-cache';
import { isOrderNotFound } from '../binance-errors';
import { logger, serializeError } from '../logger';
import { readConditionalOrderOnExchange } from '../order-sync-conditional-orders';

const STATUSES_OF_AN_ORDER_THAT_ENDED: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED']);
const NOTHING_EXECUTED = '0';

export interface PendingEntryOrder {
  apiClient: USDMClient;
  walletId: string;
  symbol: string;
  orderId: string;
  isConditional: boolean;
}

export type PendingEntryCancel =
  | { outcome: 'CANCELLED' }
  | { outcome: 'ALREADY_TRIGGERED' }
  | { outcome: 'NOT_CANCELLED'; error: unknown };

interface EntryOrderReading {
  status?: string;
  executedQty?: string | number;
  hasTriggered?: boolean;
}

const requestCancel = ({ apiClient, symbol, orderId, isConditional }: PendingEntryOrder): Promise<unknown> =>
  isConditional
    ? guardBinanceCall(() => apiClient.cancelAlgoOrder({ algoId: Number(orderId) }))
    : guardBinanceCall(() => apiClient.cancelOrder({ symbol, orderId: Number(orderId) }));

const readOrder = ({ apiClient, walletId, symbol, orderId, isConditional }: PendingEntryOrder): Promise<EntryOrderReading> =>
  isConditional
    ? readConditionalOrderOnExchange({ client: apiClient, walletId, row: { orderId, symbol } })
    : guardBinanceCall(() => apiClient.getOrder({ symbol, orderId: Number(orderId) }));

const readOutcomeOfAnOrderNotFound = async (order: PendingEntryOrder, cancelError: unknown): Promise<PendingEntryCancel> => {
  const { status, executedQty, hasTriggered } = await readOrder(order);
  const executedQuantity = parseFloat(String(executedQty ?? NOTHING_EXECUTED));

  if (STATUSES_OF_AN_ORDER_THAT_ENDED.has(String(status ?? '').toUpperCase()) && executedQuantity === 0) return { outcome: 'CANCELLED' };
  return hasTriggered ? { outcome: 'ALREADY_TRIGGERED' } : { outcome: 'NOT_CANCELLED', error: cancelError };
};

export const cancelPendingEntryOrder = async (order: PendingEntryOrder): Promise<PendingEntryCancel> => {
  const { walletId, symbol, orderId, isConditional } = order;

  try {
    await requestCancel(order);
    return { outcome: 'CANCELLED' };
  } catch (cancelError) {
    if (!isOrderNotFound(cancelError)) {
      logger.warn(
        { walletId, symbol, entryOrderId: orderId, isConditional, error: serializeError(cancelError) },
        '[FuturesUserStream] Failed to cancel pending entry order on exchange'
      );
      return { outcome: 'NOT_CANCELLED', error: cancelError };
    }

    try {
      return await readOutcomeOfAnOrderNotFound(order, cancelError);
    } catch (readError) {
      logger.warn(
        { walletId, symbol, entryOrderId: orderId, isConditional, error: serializeError(readError) },
        '[FuturesUserStream] Pending entry order is no longer open and its outcome could not be read'
      );
      return { outcome: 'NOT_CANCELLED', error: readError };
    }
  }
};
