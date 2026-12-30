import type { Order } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { ORDER_LINE_LAYOUT } from '@shared/constants';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { drawInfoTag } from '../../orderLineDrawing';
import { useOrderDragHandler } from '../../useOrderDragHandler';
import type { BackendExecution } from '../../useOrderLinesRenderer';
import { mapExecutionToOrder } from '../chartOrderHelpers';
import { renderDragPreview } from '../chartPreviewRenderers';

vi.mock('../../orderLineDrawing', () => ({ drawInfoTag: vi.fn() }));

const CHART_HEIGHT = 400;
const TOP_PRICE = 1000;
const priceToY = (price: number): number => TOP_PRICE - price;
const yToPrice = (y: number): number => TOP_PRICE - y;

const entry = (id: string, entryPrice: string, quantity: string): BackendExecution => ({
  id, symbol: 'BTCUSDT', side: 'LONG', status: 'open', entryPrice, quantity, takeProfit: '900', leverage: 5,
} as BackendExecution);

const labelWhileDraggingTheTargetTo = (price: number): { text: string; y: number } => {
  const orders: Order[] = [entry('a', '900', '1'), entry('b', '700', '3')].map((execution) => mapExecutionToOrder(execution, 'w1'));
  const { result } = renderHook(() => useOrderDragHandler({
    orders, updateOrder: vi.fn(), priceToY, yToPrice, getPriceAreaHeight: () => CHART_HEIGHT, enabled: true, getOrderAtPosition: () => null,
  }));
  act(() => { result.current.handleSLTPMouseDown(10, priceToY(900), { orderId: 'a', type: 'takeProfit', price: 900 }); });
  act(() => result.current.handleMouseMove(priceToY(price)));
  const context = new Proxy({}, { get: () => () => undefined, set: () => true });
  const manager = { getContext: () => context, getDimensions: () => ({ chartWidth: 800, chartHeight: CHART_HEIGHT }), priceToY, isFlipped: () => false };
  renderDragPreview(manager as unknown as CanvasManager, result.current, (key) => key, 'black', 'white');
  const [, text, y] = vi.mocked(drawInfoTag).mock.calls[0]!;
  return { text, y };
};

describe('the label of a dragged target', () => {
  beforeEach(() => vi.mocked(drawInfoTag).mockClear());

  it('shows the net result from the average entry of the position, with its leverage', () => {
    expect(labelWhileDraggingTheTargetTo(825).text).toBe('TP 825.00 (+49.47%)');
  });

  it('stays whole at the edges of the price area', () => {
    const halfTheTag = (ORDER_LINE_LAYOUT.LABEL_HEIGHT + ORDER_LINE_LAYOUT.LABEL_BORDER_WIDTH) / 2;
    expect(labelWhileDraggingTheTargetTo(TOP_PRICE + 50).y).toBe(halfTheTag);
    vi.mocked(drawInfoTag).mockClear();
    expect(labelWhileDraggingTheTargetTo(TOP_PRICE - CHART_HEIGHT - 50).y).toBe(CHART_HEIGHT - halfTheTag);
  });
});
