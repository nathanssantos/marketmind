import { renderHook } from '@testing-library/react';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { describe, expect, it, vi } from 'vitest';
import type { BackendExecution } from './orderLineTypes';
import { useOrderLinesRenderer } from './useOrderLinesRenderer';

const CHART_HEIGHT = 575;
const X_ON_THE_CLOSE_BUTTON = 10;
const X_ON_THE_TAG = 40;
const TEXT_WIDTH = 50;

const priceToY = (price: number): number => 300 - (price - 100) * 5;

const makeManager = (): CanvasManager => {
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (target, key: string) => target[key] ?? (key === 'measureText' ? () => ({ width: TEXT_WIDTH }) : vi.fn()),
    set: (target, key: string, value: unknown) => {
      target[key] = value;
      return true;
    },
  });
  return {
    getContext: () => ctx,
    getDimensions: () => ({ width: 800, height: 600, chartWidth: 728, chartHeight: CHART_HEIGHT }),
    getKlines: () => [{ openTime: 1000, closeTime: 2000, open: '100', high: '105', low: '95', close: '102', volume: '1' }],
    priceToY,
    indexToX: (index: number) => index * 140,
    indexToCenterX: (index: number) => index * 140 + 70,
    isFlipped: () => false,
  } as unknown as CanvasManager;
};

const execution = (overrides: Partial<BackendExecution>): BackendExecution => ({
  id: 'position',
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryPrice: '100',
  quantity: '1',
  stopLoss: null,
  takeProfit: null,
  status: 'open',
  setupType: null,
  ...overrides,
});

const LOADING_FOR_TOO_LONG_MS = 60_000;

const drawWithMarks = (loading: Map<string, number>, flashes: Map<string, number>): boolean => {
  const { result } = renderHook(() =>
    useOrderLinesRenderer({
      manager: makeManager(),
      hasTradingEnabled: true,
      hoveredOrderIdRef: { current: null },
      executions: [execution({})],
      orderLoadingMapRef: { current: loading },
      orderFlashMapRef: { current: flashes },
    }),
  );
  return result.current.renderOrderLines();
};

const drawOrders = (executions: BackendExecution[], hoveredOrderId: string | null = null) => {
  const { result, rerender } = renderHook(
    (props: { executions: BackendExecution[] }) =>
      useOrderLinesRenderer({ manager: makeManager(), hasTradingEnabled: true, hoveredOrderIdRef: { current: hoveredOrderId }, executions: props.executions }),
    { initialProps: { executions } },
  );
  result.current.renderOrderLines();
  return { result, rerender };
};

const lowerOrder = execution({ id: 'drawn-first', status: 'pending', entryPrice: '90' });
const upperOrder = execution({ id: 'drawn-last', status: 'pending', entryPrice: '91' });

describe('clicks on order tags', () => {
  it('cancels the order whose tag is on top when two tags overlap', () => {
    const { result } = drawOrders([lowerOrder, upperOrder]);
    expect(result.current.getClickedOrderId(X_ON_THE_CLOSE_BUTTON, priceToY(90.5))).toBe('drawn-last');
  });

  it('drags the order whose tag is on top when two tags overlap', () => {
    const { result } = drawOrders([lowerOrder, upperOrder]);
    expect(result.current.getOrderAtPosition(X_ON_THE_TAG, priceToY(90.5))?.id).toBe('drawn-last');
  });

  it('cancels the hovered order, which is drawn over the others', () => {
    const { result } = drawOrders([lowerOrder, upperOrder], 'drawn-first');
    expect(result.current.getClickedOrderId(X_ON_THE_CLOSE_BUTTON, priceToY(90.5))).toBe('drawn-first');
  });

  it('still reaches the lower tag where nothing covers it', () => {
    const { result } = drawOrders([lowerOrder, upperOrder]);
    expect(result.current.getClickedOrderId(X_ON_THE_CLOSE_BUTTON, priceToY(90) + 6)).toBe('drawn-first');
  });

  it('ignores the buttons of a position hidden under its own stop tag', () => {
    const { result } = drawOrders([execution({ stopLoss: '100.1' })]);
    const y = priceToY(100);
    expect(result.current.getClickedPositionActions(X_ON_THE_CLOSE_BUTTON, y)).toBeNull();
    expect(result.current.getClickedOrderId(X_ON_THE_CLOSE_BUTTON, y)).toBe('sltp:stopLoss:position');
  });

  it('has nothing to click over the panels below the price area', () => {
    const stopBelowTheChart = 38;
    const { result } = drawOrders([execution({ stopLoss: String(stopBelowTheChart) })]);
    const y = priceToY(stopBelowTheChart);
    expect(y).toBeGreaterThan(CHART_HEIGHT);
    expect(result.current.getClickedOrderId(X_ON_THE_CLOSE_BUTTON, y)).toBeNull();
    expect(result.current.getSLTPAtPosition(X_ON_THE_TAG, y)).toBeNull();
    expect(result.current.getHoveredOrder(X_ON_THE_TAG, y)).toBeNull();
  });

  it('has nothing to click once the last order is gone', () => {
    const { result, rerender } = drawOrders([lowerOrder]);
    rerender({ executions: [] });
    result.current.renderOrderLines();
    expect(result.current.getClickedOrderId(X_ON_THE_CLOSE_BUTTON, priceToY(90))).toBeNull();
  });

  it('has nothing to click after the order lines are hidden', () => {
    const { result } = drawOrders([lowerOrder]);
    result.current.forgetClickableAreas();
    expect(result.current.getClickedOrderId(X_ON_THE_CLOSE_BUTTON, priceToY(90))).toBeNull();
  });
});

describe('asking for another frame', () => {
  it('animates an order on screen that is loading or flashing', () => {
    expect(drawWithMarks(new Map([['position', Date.now()]]), new Map())).toBe(true);
    expect(drawWithMarks(new Map(), new Map([['position', performance.now()]]))).toBe(true);
  });

  it('rests when the marked order is no longer on screen', () => {
    const removedStop = 'position-sl';
    expect(drawWithMarks(new Map([['removed', Date.now()]]), new Map([[removedStop, performance.now()]]))).toBe(false);
  });

  it('stops the spinner of an order that never got an answer', () => {
    expect(drawWithMarks(new Map([['position', Date.now() - LOADING_FOR_TOO_LONG_MS]]), new Map())).toBe(false);
  });
});
