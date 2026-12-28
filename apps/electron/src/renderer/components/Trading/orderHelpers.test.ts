import type { Order, OrderStatus } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { isOpenTrade, joinEntriesWithTheirOrders, orderStateOfTrade, restsOnTheExchange, TRADE_ROW_ORDER_ID } from './orderHelpers';

const CLOSED = { closedAt: new Date(0) };

const rowOf = (orderId: string, status: OrderStatus, over: Partial<Order> = {}): Order => ({ orderId, status, ...over }) as Order;

const actionsOf = (order: Order): string[] => [
  ...(restsOnTheExchange(order) ? ['Cancel'] : []),
  ...(isOpenTrade(order) ? ['Close'] : []),
];

describe('the actions a row offers', () => {
  it.each<[string, Order, string[]]>([
    ['Cancel for a resting order', rowOf('9001', 'NEW'), ['Cancel']],
    ['Cancel for a partly filled order', rowOf('9001', 'PARTIALLY_FILLED'), ['Cancel']],
    ['nothing for a filled order', rowOf('9001', 'FILLED'), []],
    ['nothing for a cancelled order', rowOf('9001', 'CANCELED'), []],
    ['Close for an open trade', rowOf(TRADE_ROW_ORDER_ID, 'FILLED'), ['Close']],
    ['nothing for a closed trade', rowOf(TRADE_ROW_ORDER_ID, 'FILLED', CLOSED), []],
    ['nothing for a cancelled trade', rowOf(TRADE_ROW_ORDER_ID, 'CANCELED'), []],
  ])('are %s', (_name, order, actions) => {
    expect(actionsOf(order)).toEqual(actions);
  });
});

const trade = (id: string, status: string, entryOrderId: string | null): Order => ({
  id, stopLoss: 95, setupType: 'pin-inside',
  ...orderStateOfTrade({ status, quantity: '2', entryOrderId, entryOrderType: 'LIMIT' }),
} as Order);
const exchangeOrder = (orderId: string, status: string): Order => ({ id: orderId, orderId, status, executedQty: '0.5' } as Order);

describe('the row of a trade in the orders list', () => {
  it.each([
    { status: 'pending', shown: 'NEW', executedQty: '0' },
    { status: 'open', shown: 'FILLED', executedQty: '2' },
    { status: 'closed', shown: 'FILLED', executedQty: '2' },
    { status: 'cancelled', shown: 'CANCELED', executedQty: '2' },
  ])('shows a $status trade as $shown', ({ status, shown, executedQty }) => {
    expect(trade('t1', status, 'o1')).toMatchObject({ status: shown, executedQty });
  });

  it.each(['NEW', 'PARTIALLY_FILLED'])('is one row with its entry order, in the %s status of the order', (status) => {
    const rows = joinEntriesWithTheirOrders([exchangeOrder('o1', status)], [trade('t1', 'pending', 'o1')]);

    expect(rows).toEqual([expect.objectContaining({ id: 't1', orderId: 'o1', status, executedQty: '0.5', stopLoss: 95, setupType: 'pin-inside' })]);
  });

  it('can be cancelled by its entry order when that order is not in the list', () => {
    const [row] = joinEntriesWithTheirOrders([], [trade('t1', 'pending', 'o1')]);

    expect(row).toMatchObject({ orderId: 'o1', status: 'NEW' });
    expect(restsOnTheExchange(row!)).toBe(true);
  });

  it('offers no cancel for a pending trade that has no order', () => {
    const [row] = joinEntriesWithTheirOrders([], [trade('t1', 'pending', null)]);

    expect(row).toMatchObject({ status: 'NEW' });
    expect(restsOnTheExchange(row!)).toBe(false);
  });

  it('stays apart from the orders when the trade is open', () => {
    const rows = joinEntriesWithTheirOrders([exchangeOrder('o1', 'FILLED')], [trade('t1', 'open', 'o1')]);

    expect(rows.map(({ id }) => id)).toEqual(['o1', 't1']);
    expect(isOpenTrade(rows[1]!)).toBe(true);
  });
});
