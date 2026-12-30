import type { Order } from '@marketmind/types';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DRAG_THRESHOLD_PX, useOrderDragHandler } from './useOrderDragHandler';

const TOP_PRICE = 1000;
const PRICE_PER_PX = 2;
const priceToY = (price: number): number => (TOP_PRICE - price) / PRICE_PER_PX;
const yToPrice = (y: number): number => TOP_PRICE - y * PRICE_PER_PX;
const GRABBED_PX_BELOW_THE_LINE = 7;

const orderOf = (status: 'NEW' | 'FILLED'): Order => ({
  id: 'order-1', symbol: 'BTCUSDT', status, side: 'BUY', orderDirection: 'long', entryPrice: 500, price: '500', stopLoss: 400, takeProfit: 600,
} as Order);

const LINES = [
  { line: 'an entry', order: orderOf('NEW'), field: 'entryPrice', price: 500 },
  { line: 'a stop', order: orderOf('FILLED'), field: 'stopLoss', price: 400 },
  { line: 'a target', order: orderOf('FILLED'), field: 'takeProfit', price: 600 },
];

describe.each(LINES)('grabbing the tag of $line a few pixels off its line', ({ order, field, price }) => {
  const cursorAtGrab = priceToY(price) + GRABBED_PX_BELOW_THE_LINE;

  const grab = () => {
    const updateOrder = vi.fn();
    const { result } = renderHook(() => useOrderDragHandler({
      orders: [order], updateOrder, priceToY, yToPrice, enabled: true, getOrderAtPosition: () => order,
    }));
    act(() => {
      if (field === 'entryPrice') result.current.handleMouseDown(10, cursorAtGrab);
      else result.current.handleSLTPMouseDown(10, cursorAtGrab, { orderId: 'order-1', type: field as 'stopLoss' | 'takeProfit', price });
    });
    expect(result.current.isDragging).toBe(true);
    const moveBy = (px: number): void => act(() => result.current.handleMouseMove(cursorAtGrab + px));
    const release = (): void => act(() => result.current.handleMouseUp());
    return { result, updateOrder, moveBy, release };
  };

  it('sends nothing for a plain click, and the line stays where it is', () => {
    const { result, updateOrder, release } = grab();
    expect(result.current.getPreviewPrice()).toBe(price);

    release();

    expect(updateOrder).not.toHaveBeenCalled();
    expect(result.current.isDragging).toBe(false);
  });

  it('sends nothing when the hand shakes by less than the threshold', () => {
    const { result, updateOrder, moveBy, release } = grab();
    moveBy(DRAG_THRESHOLD_PX - 1);
    expect(result.current.getPreviewPrice()).toBe(price);

    release();

    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('sends nothing when the line is brought back to where it was', () => {
    const { updateOrder, moveBy, release } = grab();
    moveBy(20);
    moveBy(0);
    release();

    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('moves the line by what the cursor moved, and sends that price', () => {
    const { result, updateOrder, moveBy, release } = grab();
    moveBy(-10);
    expect(result.current.getPreviewPrice()).toBe(price + 10 * PRICE_PER_PX);

    release();

    expect(updateOrder.mock.calls).toEqual([['order-1', { [field]: price + 10 * PRICE_PER_PX }]]);
  });

  it('sends nothing on a click made after the drag was cancelled', () => {
    const { result, updateOrder, moveBy, release } = grab();
    moveBy(-10);
    act(() => result.current.cancelDrag());
    release();

    expect(updateOrder).not.toHaveBeenCalled();
  });
});

describe('grabbing the stop or target tag of an order that is still waiting', () => {
  it.each(['stopLoss', 'takeProfit'] as const)('takes the click on the %s, so the entry under it does not move', (type) => {
    const waiting = orderOf('NEW');
    const { result } = renderHook(() => useOrderDragHandler({
      orders: [waiting], updateOrder: vi.fn(), priceToY, yToPrice, enabled: true, getOrderAtPosition: () => waiting,
    }));
    let taken = false;
    act(() => {
      taken = result.current.handleSLTPMouseDown(10, 10, { orderId: 'order-1', type, price: 400 });
    });
    expect(taken).toBe(true);
    expect(result.current.isDragging).toBe(false);
  });
});

describe('dragging a target of a position', () => {
  const PRICE_AREA_HEIGHT = 400;
  const entry = (id: string, entryPrice: number, quantity: number, orderDirection: 'long' | 'short' = 'long'): Order => ({
    id, symbol: 'BTCUSDT', status: 'FILLED', side: orderDirection === 'long' ? 'BUY' : 'SELL', orderDirection, entryPrice, price: String(entryPrice), quantity, takeProfit: 600,
  } as Order);

  const dragTargetTo = (orders: Order[], price: number) => {
    const updateOrder = vi.fn();
    const onTargetRefused = vi.fn();
    const { result } = renderHook(() => useOrderDragHandler({
      orders, updateOrder, onTargetRefused, priceToY, yToPrice, getPriceAreaHeight: () => PRICE_AREA_HEIGHT, enabled: true, getOrderAtPosition: () => null,
    }));
    act(() => { result.current.handleSLTPMouseDown(10, priceToY(600), { orderId: orders[0]!.id!, type: 'takeProfit', price: 600 }); });
    act(() => result.current.handleMouseMove(priceToY(price)));
    act(() => result.current.handleMouseUp());
    return { updateOrder, onTargetRefused };
  };

  it('says why a target on the losing side is refused, and sends nothing', () => {
    const long = dragTargetTo([entry('a', 500, 1)], 450);
    expect(long.updateOrder).not.toHaveBeenCalled();
    expect(long.onTargetRefused.mock.calls).toEqual([[{ entryPrice: 500, side: 'LONG' }]]);

    const short = dragTargetTo([entry('a', 700, 1, 'short')], 750);
    expect(short.updateOrder).not.toHaveBeenCalled();
    expect(short.onTargetRefused.mock.calls).toEqual([[{ entryPrice: 700, side: 'SHORT' }]]);
  });

  it('compares the target with the average entry of the position', () => {
    const entries = [entry('a', 560, 1), entry('b', 500, 3)];
    const above = dragTargetTo(entries, 530);
    expect(above.onTargetRefused).not.toHaveBeenCalled();
    expect(above.updateOrder.mock.calls).toEqual([['a', { takeProfit: 530 }], ['b', { takeProfit: 530 }]]);

    const below = dragTargetTo(entries, 510);
    expect(below.updateOrder).not.toHaveBeenCalled();
    expect(below.onTargetRefused.mock.calls).toEqual([[{ entryPrice: 515, side: 'LONG' }]]);
  });

  it('stops the line at the edge of the price area', () => {
    const { updateOrder } = dragTargetTo([entry('a', 500, 1)], TOP_PRICE + 300);
    expect(updateOrder.mock.calls).toEqual([['a', { takeProfit: TOP_PRICE }]]);

    const short = dragTargetTo([entry('a', 700, 1, 'short')], 50);
    expect(short.updateOrder.mock.calls).toEqual([['a', { takeProfit: yToPrice(PRICE_AREA_HEIGHT) }]]);
  });
});
