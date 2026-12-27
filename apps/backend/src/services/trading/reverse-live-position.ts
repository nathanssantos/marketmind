import type { FuturesOrder } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { guardBinanceCall } from '../binance-api-cache';
import {
  cancelFuturesAlgoOrder,
  cancelFuturesOrder,
  getOpenAlgoOrders,
  getOpenOrders,
  getPosition,
} from '../binance-futures-client';
import { logger, serializeError } from '../logger';
import { isFuturesClientOrderIdIssuedByTheApp } from './submit-outcome-recovery';

export const EXCHANGE_SETTLEMENT = {
  MAX_READS: 10,
  READ_INTERVAL_MS: 300,
} as const;

const FINAL_ORDER_STATUSES: ReadonlySet<string> = new Set(['FILLED', 'CANCELED', 'EXPIRED', 'EXPIRED_IN_MATCH', 'REJECTED']);

const waitForNextRead = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, EXCHANGE_SETTLEMENT.READ_INTERVAL_MS));

export const readFinalExecutedQuantity = async ({ client, symbol, order }: {
  client: USDMClient;
  symbol: string;
  order: Pick<FuturesOrder, 'orderId' | 'status' | 'executedQty'>;
}): Promise<number | null> => {
  if (FINAL_ORDER_STATUSES.has(order.status)) return parseFloat(order.executedQty);

  for (let read = 1; read <= EXCHANGE_SETTLEMENT.MAX_READS; read += 1) {
    await waitForNextRead();
    try {
      const current = await guardBinanceCall(() => client.getOrder({ symbol, orderId: Number(order.orderId) }));
      if (FINAL_ORDER_STATUSES.has(current.status)) return parseFloat(String(current.executedQty));
    } catch (error) {
      logger.warn({ symbol, orderId: order.orderId, read, error: serializeError(error) }, '[Reverse] Close order could not be read');
    }
  }

  return null;
};

export const cancelOpenOrdersOfTheApp = async (client: USDMClient, symbol: string): Promise<void> => {
  const [regularOrders, algoOrders] = await Promise.all([getOpenOrders(client, symbol), getOpenAlgoOrders(client, symbol)]);
  await Promise.all([
    ...regularOrders
      .filter((order) => isFuturesClientOrderIdIssuedByTheApp(order.clientOrderId))
      .map((order) => cancelFuturesOrder(client, symbol, order.orderId)),
    ...algoOrders
      .filter((order) => isFuturesClientOrderIdIssuedByTheApp(order.clientAlgoId))
      .map((order) => cancelFuturesAlgoOrder(client, order.algoId)),
  ]);
};

export const isSymbolFlatOnExchange = async (client: USDMClient, symbol: string): Promise<boolean> => {
  for (let read = 1; read < EXCHANGE_SETTLEMENT.MAX_READS; read += 1) {
    if (!(await getPosition(client, symbol))) return true;
    await waitForNextRead();
  }
  return !(await getPosition(client, symbol));
};
