import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { emptyOpenOrderLists, restoreOrdersStillOpen } from './openOrderLists';

const LIMIT_ORDERS = [['futuresTrading', 'getOpenOrders'], { input: { walletId: 'w1' } }];
const ALGO_ORDERS = [['futuresTrading', 'getOpenAlgoOrders'], { input: { walletId: 'w1' } }];

const btcLimit = { orderId: '1', symbol: 'BTCUSDT' };
const ethLimit = { orderId: '2', symbol: 'ETHUSDT' };
const btcStop = { algoId: '3', symbol: 'BTCUSDT' };

const clientWithOrders = (): QueryClient => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(LIMIT_ORDERS, [btcLimit, ethLimit]);
  queryClient.setQueryData(ALGO_ORDERS, [btcStop]);
  return queryClient;
};

describe('emptyOpenOrderLists', () => {
  it('hides the orders of one symbol and keeps the others on their charts', () => {
    const queryClient = clientWithOrders();

    const { orderIds } = emptyOpenOrderLists(queryClient, 'BTCUSDT');

    expect([...orderIds]).toEqual(['1', '3']);
    expect(queryClient.getQueryData(LIMIT_ORDERS)).toEqual([ethLimit]);
    expect(queryClient.getQueryData(ALGO_ORDERS)).toEqual([]);
  });

  it('gives back the orders the exchange did not cancel', () => {
    const queryClient = clientWithOrders();
    const { lists } = emptyOpenOrderLists(queryClient, 'BTCUSDT');

    restoreOrdersStillOpen(queryClient, lists, new Set(['1']));

    expect(queryClient.getQueryData(LIMIT_ORDERS)).toEqual([ethLimit]);
    expect(queryClient.getQueryData(ALGO_ORDERS)).toEqual([btcStop]);
  });
});
