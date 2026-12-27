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

const requestCancel = ({ apiClient, symbol, orderId, isConditional }: PendingEntryOrder): Promise<unknown> =>
  isConditional
    ? guardBinanceCall(() => apiClient.cancelAlgoOrder({ algoId: Number(orderId) }))
    : guardBinanceCall(() => apiClient.cancelOrder({ symbol, orderId: Number(orderId) }));

const endedWithNothingFilled = async ({ apiClient, walletId, symbol, orderId, isConditional }: PendingEntryOrder): Promise<boolean> => {
  const order = isConditional
    ? await readConditionalOrderOnExchange({ client: apiClient, walletId, row: { orderId, symbol } })
    : await guardBinanceCall(() => apiClient.getOrder({ symbol, orderId: Number(orderId) }));
  const status = String(order.status ?? '').toUpperCase();
  const executedQuantity = parseFloat(String(order.executedQty ?? NOTHING_EXECUTED));

  return STATUSES_OF_AN_ORDER_THAT_ENDED.has(status) && executedQuantity === 0;
};

export const cancelPendingEntryOrder = async (order: PendingEntryOrder): Promise<boolean> => {
  const { walletId, symbol, orderId, isConditional } = order;

  try {
    await requestCancel(order);
    return true;
  } catch (cancelError) {
    if (!isOrderNotFound(cancelError)) {
      logger.warn(
        { walletId, symbol, entryOrderId: orderId, isConditional, error: serializeError(cancelError) },
        '[FuturesUserStream] Failed to cancel pending entry order on exchange'
      );
      return false;
    }
  }

  try {
    return await endedWithNothingFilled(order);
  } catch (readError) {
    logger.warn(
      { walletId, symbol, entryOrderId: orderId, isConditional, error: serializeError(readError) },
      '[FuturesUserStream] Pending entry order is no longer open and its outcome could not be read'
    );
    return false;
  }
};
