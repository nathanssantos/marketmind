import type { USDMClient } from 'binance';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { isOrderNotFound } from '../binance/binance-errors';
import { ORDER_REQUEST_LIMIT_MS, withinTimeLimit } from '../binance/bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import { readConditionalOrderOnExchange, type AlgoOrderOnExchange, type FilledAlgoOrder } from '../order-sync/order-sync-conditional-orders';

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
  | { outcome: 'ALREADY_TRIGGERED'; fill?: FilledAlgoOrder }
  | { outcome: 'NOT_CANCELLED'; error: unknown };

interface EntryOrderReading {
  status?: string;
  executedQty?: string | number;
  avgPrice?: string | number;
  hasTriggered?: boolean;
  filledAlgoOrder?: AlgoOrderOnExchange;
}

const requestCancel = ({ apiClient, symbol, orderId, isConditional }: PendingEntryOrder): Promise<unknown> =>
  isConditional
    ? guardBinanceCall(() => withinTimeLimit(apiClient.cancelAlgoOrder({ algoId: Number(orderId) }), ORDER_REQUEST_LIMIT_MS))
    : guardBinanceCall(() => withinTimeLimit(apiClient.cancelOrder({ symbol, orderId: Number(orderId) }), ORDER_REQUEST_LIMIT_MS));

const readOrder = ({ apiClient, walletId, symbol, orderId, isConditional }: PendingEntryOrder): Promise<EntryOrderReading> =>
  isConditional
    ? readConditionalOrderOnExchange({ client: apiClient, walletId, row: { orderId, symbol } })
    : guardBinanceCall(() => apiClient.getOrder({ symbol, orderId: Number(orderId) }));

export const readOutcomeOfEntryOrder = async (order: PendingEntryOrder, cancelError: unknown): Promise<PendingEntryCancel> => {
  const { status, executedQty, avgPrice, hasTriggered, filledAlgoOrder } = await withinTimeLimit(readOrder(order), ORDER_REQUEST_LIMIT_MS);
  const executedQuantity = parseFloat(String(executedQty ?? NOTHING_EXECUTED));

  if (STATUSES_OF_AN_ORDER_THAT_ENDED.has(String(status ?? '').toUpperCase()) && executedQuantity === 0) return { outcome: 'CANCELLED' };
  if (!hasTriggered) return { outcome: 'NOT_CANCELLED', error: cancelError };
  if (!filledAlgoOrder) return { outcome: 'ALREADY_TRIGGERED' };
  return {
    outcome: 'ALREADY_TRIGGERED',
    fill: { walletId: order.walletId, algoOrder: filledAlgoOrder, executedQty: String(executedQty), avgPrice: String(avgPrice) },
  };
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
      return await readOutcomeOfEntryOrder(order, cancelError);
    } catch (readError) {
      logger.warn(
        { walletId, symbol, entryOrderId: orderId, isConditional, error: serializeError(readError) },
        '[FuturesUserStream] Pending entry order is no longer open and its outcome could not be read'
      );
      return { outcome: 'NOT_CANCELLED', error: readError };
    }
  }
};
