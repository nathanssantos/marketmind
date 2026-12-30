import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useChartInteraction, type UseChartInteractionProps } from '../useChartInteraction';

const LEFT = 0;
const MIDDLE = 1;
const RIGHT = 2;
const LEFT_HELD = 1;
const NOTHING_HELD = 0;

const mouse = (overrides: Partial<MouseEvent> = {}): React.MouseEvent<HTMLCanvasElement> =>
  ({
    button: LEFT,
    buttons: LEFT_HELD,
    clientX: 100,
    clientY: 100,
    shiftKey: false,
    altKey: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides,
  }) as unknown as React.MouseEvent<HTMLCanvasElement>;

const setUp = (overrides: { isDragging?: boolean; shiftPressed?: boolean; altPressed?: boolean } = {}) => {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const orderDragHandler = {
    isDragging: overrides.isDragging ?? false,
    handleMouseMove: vi.fn(),
    handleMouseDown: vi.fn(() => false),
    handleMouseUp: vi.fn(),
    cancelDrag: vi.fn(),
    handleSLTPMouseDown: vi.fn(() => false),
  };
  const onLongEntry = vi.fn();
  const onShortEntry = vi.fn();
  const startPan = vi.fn();
  const orderPreviewRef = { current: null };
  const props = {
    manager: {
      getDimensions: () => ({ width: 800, height: 600, chartWidth: 760, chartHeight: 520, volumeHeight: 0 }),
      indexToX: () => 400,
      yToPrice: () => 50000,
      markDirty: vi.fn(),
    },
    canvasRef: { current: canvas },
    klines: [],
    showVolume: false,
    isPanning: false,
    shiftPressed: overrides.shiftPressed ?? false,
    altPressed: overrides.altPressed ?? false,
    mousePositionRef: { current: null },
    orderPreviewRef,
    hoveredMAIndexRef: { current: undefined },
    hoveredOrderIdRef: { current: null },
    lastHoveredOrderRef: { current: null },
    setHoveredKline: vi.fn(),
    setOrderToClose: vi.fn(),
    getHoveredOrder: () => null,
    getClickedOrderId: () => null,
    getSLTPAtPosition: () => null,
    orderDragHandler,
    cursorManager: { setCursor: vi.fn(), getCursor: () => 'crosshair' },
    handleMouseMove: vi.fn(),
    handleMouseDown: startPan,
    handleMouseUp: vi.fn(),
    handleMouseLeave: vi.fn(),
    onLongEntry,
    onShortEntry,
  } as unknown as UseChartInteractionProps;
  const { result } = renderHook(() => useChartInteraction(props));
  return { result, orderDragHandler, onLongEntry, onShortEntry, startPan, orderPreviewRef };
};

describe('entry with Shift or Alt', () => {
  it.each([
    ['Shift', { shiftPressed: true }],
    ['Alt', { altPressed: true }],
  ])('creates no order when %s is no longer held at the click', (_key, stuck) => {
    const { result, onLongEntry, onShortEntry, startPan } = setUp(stuck);
    result.current.handleCanvasMouseDown(mouse());
    expect(onLongEntry).not.toHaveBeenCalled();
    expect(onShortEntry).not.toHaveBeenCalled();
    expect(startPan).toHaveBeenCalledTimes(1);
  });

  it('shows no order preview when the key is no longer held', () => {
    const { result, orderPreviewRef } = setUp({ shiftPressed: true });
    result.current.handleCanvasMouseMove(mouse({ buttons: NOTHING_HELD }));
    expect(orderPreviewRef.current).toBeNull();
  });

  it('creates the order while the key is held', () => {
    const long = setUp({ shiftPressed: true });
    long.result.current.handleCanvasMouseDown(mouse({ shiftKey: true }));
    expect(long.onLongEntry).toHaveBeenCalledWith(50000);

    const short = setUp({ altPressed: true });
    short.result.current.handleCanvasMouseDown(mouse({ altKey: true }));
    expect(short.onShortEntry).toHaveBeenCalledWith(50000);
  });
});

describe('dragging an order line', () => {
  it('follows the cursor while the left button is held', () => {
    const { result, orderDragHandler } = setUp({ isDragging: true });
    result.current.handleCanvasMouseMove(mouse({ clientY: 140 }));
    expect(orderDragHandler.handleMouseMove).toHaveBeenCalledWith(140);
    expect(orderDragHandler.cancelDrag).not.toHaveBeenCalled();
  });

  it('gives the drag up when the button was released out of sight', () => {
    const { result, orderDragHandler } = setUp({ isDragging: true });
    result.current.handleCanvasMouseMove(mouse({ buttons: NOTHING_HELD }));
    expect(orderDragHandler.handleMouseMove).not.toHaveBeenCalled();
    expect(orderDragHandler.cancelDrag).toHaveBeenCalledTimes(1);
  });

  it('gives the drag up when the window loses focus', () => {
    const { orderDragHandler } = setUp({ isDragging: true });
    window.dispatchEvent(new Event('blur'));
    expect(orderDragHandler.cancelDrag).toHaveBeenCalledTimes(1);
  });

  it('sends the new price only when the left button is released', () => {
    const { result, orderDragHandler } = setUp({ isDragging: true });
    result.current.handleCanvasMouseUp(mouse({ button: RIGHT }));
    expect(orderDragHandler.handleMouseUp).not.toHaveBeenCalled();
    result.current.handleCanvasMouseUp(mouse({ button: LEFT }));
    expect(orderDragHandler.handleMouseUp).toHaveBeenCalledTimes(1);
  });

  const outside = (type: 'mousemove' | 'mouseup', init: MouseEventInit): void => {
    document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init }));
  };

  it('keeps following the cursor outside the chart', () => {
    const { result, orderDragHandler } = setUp({ isDragging: true });
    result.current.handleCanvasMouseLeave();
    outside('mousemove', { buttons: LEFT_HELD, clientY: -40 });
    expect(orderDragHandler.cancelDrag).not.toHaveBeenCalled();
    expect(orderDragHandler.handleMouseMove).toHaveBeenCalledWith(-40);
  });

  it('sends the new price when the left button is released outside the chart', () => {
    const { orderDragHandler } = setUp({ isDragging: true });
    outside('mouseup', { button: RIGHT });
    expect(orderDragHandler.handleMouseUp).not.toHaveBeenCalled();
    outside('mouseup', { button: LEFT });
    expect(orderDragHandler.handleMouseUp).toHaveBeenCalledTimes(1);
  });

  it('gives the drag up when the button turns out to be released outside the chart', () => {
    const { orderDragHandler } = setUp({ isDragging: true });
    outside('mousemove', { buttons: NOTHING_HELD, clientY: 90 });
    expect(orderDragHandler.handleMouseMove).not.toHaveBeenCalled();
    expect(orderDragHandler.cancelDrag).toHaveBeenCalledTimes(1);
  });

  it('listens outside the chart only during a drag', () => {
    const { orderDragHandler } = setUp();
    outside('mousemove', { buttons: LEFT_HELD, clientY: 90 });
    outside('mouseup', { button: LEFT });
    expect(orderDragHandler.handleMouseMove).not.toHaveBeenCalled();
    expect(orderDragHandler.handleMouseUp).not.toHaveBeenCalled();
  });

  it('ignores another button pressed during the drag', () => {
    const { result, orderDragHandler, startPan } = setUp({ isDragging: true });
    result.current.handleCanvasMouseDown(mouse({ button: MIDDLE }));
    expect(orderDragHandler.handleMouseDown).not.toHaveBeenCalled();
    expect(startPan).not.toHaveBeenCalled();
  });
});
