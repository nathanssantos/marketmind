import type { Order, OrderStatus } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { isOpenTrade, restsOnTheExchange, TRADE_ROW_ORDER_ID } from './orderHelpers';

const CLOSED = { closedAt: new Date(0) };

const row = (orderId: string, status: OrderStatus, over: Partial<Order> = {}): Order => ({ orderId, status, ...over }) as Order;

const actionsOf = (order: Order): string[] => [
  ...(restsOnTheExchange(order) ? ['Cancel'] : []),
  ...(isOpenTrade(order) ? ['Close'] : []),
];

describe('the actions a row offers', () => {
  it.each<[string, Order, string[]]>([
    ['Cancel for a resting order', row('9001', 'NEW'), ['Cancel']],
    ['Cancel for a partly filled order', row('9001', 'PARTIALLY_FILLED'), ['Cancel']],
    ['nothing for a filled order', row('9001', 'FILLED'), []],
    ['nothing for a cancelled order', row('9001', 'CANCELED'), []],
    ['Close for an open trade', row(TRADE_ROW_ORDER_ID, 'FILLED'), ['Close']],
    ['nothing for a closed trade', row(TRADE_ROW_ORDER_ID, 'FILLED', CLOSED), []],
    ['nothing for a cancelled trade', row(TRADE_ROW_ORDER_ID, 'CANCELED'), []],
  ])('are %s', (_name, order, actions) => {
    expect(actionsOf(order)).toEqual(actions);
  });
});
