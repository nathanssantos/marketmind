import { sleep } from '@marketmind/utils';
import type { FuturesOrder } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { guardBinanceCall } from '../binance/binance-api-cache';
import {
  cancelFuturesAlgoOrder,
  cancelFuturesOrder,
  getOpenAlgoOrders,
  getOpenOrders,
  getPosition,
} from '../binance/binance-futures-client';
import { ORDER_LOOKUP_LIMIT_MS, withinTimeLimit } from '../binance/bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import { isFuturesClientOrderIdIssuedByTheApp } from './submit-outcome-recovery';

export const EXCHANGE_SETTLEMENT = {
  MAX_READS: 10,
  READ_INTERVAL_MS: 300,
} as const;

const FINAL_ORDER_STATUSES: ReadonlySet<string> = new Set(['FILLED', 'CANCELED', 'EXPIRED', 'EXPIRED_IN_MATCH', 'REJECTED']);

const waitForNextRead = (): Promise<void> => sleep(EXCHANGE_SETTLEMENT.READ_INTERVAL_MS);

type SentOrder = Pick<FuturesOrder, 'orderId' | 'status' | 'executedQty'>;

export const readFinalOrder = async <Order extends SentOrder>({ getClient, symbol, order }: {
  getClient: () => USDMClient;
  symbol: string;
  order: Order;
}): Promise<Order | null> => {
  if (FINAL_ORDER_STATUSES.has(order.status)) return order;

  for (let read = 1; read <= EXCHANGE_SETTLEMENT.MAX_READS; read += 1) {
    await waitForNextRead();
    try {
      const current = await guardBinanceCall(() => withinTimeLimit(getClient().getOrder({ symbol, orderId: Number(order.orderId) }), ORDER_LOOKUP_LIMIT_MS));
      if (FINAL_ORDER_STATUSES.has(current.status)) {
        return { ...order, status: current.status, executedQty: String(current.executedQty), avgPrice: String(current.avgPrice) };
      }
    } catch (error) {
      logger.warn({ symbol, orderId: order.orderId, read, error: serializeError(error) }, 'Close order could not be read');
    }
  }

  return null;
};

export const readFinalExecutedQuantity = async ({ client, symbol, order }: {
  client: USDMClient;
  symbol: string;
  order: SentOrder;
}): Promise<number | null> => {
  const finalOrder = await readFinalOrder({ getClient: () => client, symbol, order });
  return finalOrder && parseFloat(finalOrder.executedQty);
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
