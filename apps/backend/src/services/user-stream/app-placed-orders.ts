import type { USDMClient } from 'binance';
import { getOpenAlgoOrders, getOpenOrders } from '../binance-futures-client';
import { logger, serializeError } from '../logger';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import type { ExchangeOrderRef } from './cancel-exchange-orders';
import { cancelExchangeOrder } from './cancel-exchange-orders';

export interface OpenOrdersByOrigin {
  placedByTheApp: ExchangeOrderRef[];
  placedOutsideTheApp: ExchangeOrderRef[];
}

interface OpenOrderWithClientId extends ExchangeOrderRef {
  clientId: string | null | undefined;
}

const withoutClientId = ({ symbol, orderId, isAlgo }: OpenOrderWithClientId): ExchangeOrderRef => ({ symbol, orderId, isAlgo });

export const readOpenOrdersByOrigin = async (apiClient: USDMClient, symbol: string): Promise<OpenOrdersByOrigin | null> => {
  try {
    const [regularOrders, algoOrders] = await Promise.all([getOpenOrders(apiClient, symbol), getOpenAlgoOrders(apiClient, symbol)]);
    const openOrders: OpenOrderWithClientId[] = [
      ...regularOrders.map((order) => ({ symbol, orderId: order.orderId, isAlgo: false, clientId: order.clientOrderId })),
      ...algoOrders.map((order) => ({ symbol, orderId: order.algoId, isAlgo: true, clientId: order.clientAlgoId })),
    ];
    return {
      placedByTheApp: openOrders.filter((order) => isFuturesClientOrderIdIssuedByTheApp(order.clientId)).map(withoutClientId),
      placedOutsideTheApp: openOrders.filter((order) => !isFuturesClientOrderIdIssuedByTheApp(order.clientId)).map(withoutClientId),
    };
  } catch (error) {
    logger.warn({ symbol, error: serializeError(error) }, '[FuturesUserStream] Could not read the open orders of the symbol');
    return null;
  }
};

export const cancelOpenOrdersPlacedByTheApp = async (
  apiClient: USDMClient,
  symbol: string,
  orderIdsToLeave: ReadonlySet<string>,
): Promise<void> => {
  const openOrders = await readOpenOrdersByOrigin(apiClient, symbol);
  if (!openOrders) {
    logger.warn({ symbol }, '[FuturesUserStream] Open orders of the symbol not read after close - no order cancelled');
    return;
  }

  const ordersToCancel = openOrders.placedByTheApp.filter((order) => !orderIdsToLeave.has(order.orderId));
  await Promise.all(ordersToCancel.map((order) => cancelExchangeOrder(apiClient, order)));

  logger.info(
    { symbol, cancelled: ordersToCancel.length, placedOutsideTheApp: openOrders.placedOutsideTheApp.length },
    '[FuturesUserStream] Cancelled the open orders the app placed on the symbol after close'
  );
};
