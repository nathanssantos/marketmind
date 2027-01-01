import { sleep } from '@marketmind/utils';
import type { USDMClient } from 'binance';
import type { TradeExecution } from '../../db/schema';
import { cancelFuturesAlgoOrder, cancelFuturesOrder } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import type { ProtectionLeg } from '../trading/entry-protection';

const CANCEL_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = 100;

export interface ExchangeOrderRef {
  symbol: string;
  orderId: string;
  isAlgo: boolean;
}

export interface StoredProtectionOrder extends ExchangeOrderRef {
  leg: ProtectionLeg;
  price: string | null;
}

type StoredProtectionIds = Pick<
  TradeExecution,
  'symbol' | 'stopLoss' | 'takeProfit' | 'stopLossAlgoId' | 'stopLossOrderId' | 'takeProfitAlgoId' | 'takeProfitOrderId'
>;

const sendCancel = (apiClient: USDMClient, order: ExchangeOrderRef): Promise<void> =>
  order.isAlgo
    ? cancelFuturesAlgoOrder(apiClient, order.orderId)
    : cancelFuturesOrder(apiClient, order.symbol, order.orderId);

export const cancelExchangeOrder = async (apiClient: USDMClient, order: ExchangeOrderRef, attempts = CANCEL_ATTEMPTS): Promise<boolean> => {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await sendCancel(apiClient, order);
      return true;
    } catch (error) {
      if (attempt === attempts) {
        logger.error(
          { error: serializeError(error), ...order },
          '[FuturesUserStream] ! CRITICAL: Failed to cancel an order after retries - manual check recommended'
        );
        return false;
      }
      logger.warn(
        { error: serializeError(error), ...order, attempt, maxAttempts: attempts },
        '[FuturesUserStream] Retry cancelling an order'
      );
      await sleep(RETRY_BACKOFF_MS * attempt);
    }
  }
  return false;
};

export const storedProtectionOrdersOf = (execution: StoredProtectionIds): StoredProtectionOrder[] =>
  [
    { orderId: execution.stopLossAlgoId, isAlgo: true, leg: 'STOP_LOSS' as const, price: execution.stopLoss },
    { orderId: execution.stopLossOrderId, isAlgo: false, leg: 'STOP_LOSS' as const, price: execution.stopLoss },
    { orderId: execution.takeProfitAlgoId, isAlgo: true, leg: 'TAKE_PROFIT' as const, price: execution.takeProfit },
    { orderId: execution.takeProfitOrderId, isAlgo: false, leg: 'TAKE_PROFIT' as const, price: execution.takeProfit },
  ].flatMap(({ orderId, ...order }) => (orderId ? [{ ...order, symbol: execution.symbol, orderId }] : []));
