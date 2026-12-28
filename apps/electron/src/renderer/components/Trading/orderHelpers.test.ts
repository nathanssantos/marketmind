import type { Order } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { isOpenTrade, joinEntriesWithTheirOrders, orderStateOfTrade, restsOnTheExchange } from './orderHelpers';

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
