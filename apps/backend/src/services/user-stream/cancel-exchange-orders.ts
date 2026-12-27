import type { USDMClient } from 'binance';
import type { TradeExecution } from '../../db/schema';
import { cancelFuturesAlgoOrder, cancelFuturesOrder } from '../binance-futures-client';
import { logger, serializeError } from '../logger';

const CANCEL_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = 100;

export interface ExchangeOrderRef {
  symbol: string;
  orderId: string;
  isAlgo: boolean;
}

type StoredProtectionIds = Pick<
  TradeExecution,
  'symbol' | 'stopLossAlgoId' | 'stopLossOrderId' | 'takeProfitAlgoId' | 'takeProfitOrderId'
>;

const sendCancel = (apiClient: USDMClient, order: ExchangeOrderRef): Promise<void> =>
  order.isAlgo
    ? cancelFuturesAlgoOrder(apiClient, order.orderId)
    : cancelFuturesOrder(apiClient, order.symbol, order.orderId);

export const cancelExchangeOrder = async (apiClient: USDMClient, order: ExchangeOrderRef): Promise<void> => {
  for (let attempt = 1; attempt <= CANCEL_ATTEMPTS; attempt++) {
    try {
      await sendCancel(apiClient, order);
      return;
    } catch (error) {
      if (attempt === CANCEL_ATTEMPTS) {
        logger.error(
          { error: serializeError(error), ...order },
          '[FuturesUserStream] ! CRITICAL: Failed to cancel an order after retries - manual check recommended'
        );
        return;
      }
      logger.warn(
        { error: serializeError(error), ...order, attempt, maxAttempts: CANCEL_ATTEMPTS },
        '[FuturesUserStream] Retry cancelling an order'
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS * attempt));
    }
  }
};

export const storedProtectionOrdersOf = (execution: StoredProtectionIds): ExchangeOrderRef[] =>
  [
    { orderId: execution.stopLossAlgoId, isAlgo: true },
    { orderId: execution.stopLossOrderId, isAlgo: false },
    { orderId: execution.takeProfitAlgoId, isAlgo: true },
    { orderId: execution.takeProfitOrderId, isAlgo: false },
  ].flatMap(({ orderId, isAlgo }) => (orderId ? [{ symbol: execution.symbol, orderId, isAlgo }] : []));

export const cancelStoredProtectionOrders = async (apiClient: USDMClient, execution: StoredProtectionIds): Promise<void> => {
  await Promise.all(storedProtectionOrdersOf(execution).map((order) => cancelExchangeOrder(apiClient, order)));
};
