import { renderHook } from '@testing-library/react';
import type { SymbolTrailingConfig, WalletTrailingConfig } from '@marketmind/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatChartPrice } from '@renderer/utils/formatters';
import { ORDER_LINE_LAYOUT } from '@shared/constants/chartColors';
import type { CanvasManager } from '../../utils/canvas/CanvasManager';
import type { BackendExecution, TrailingStopLine } from './orderLineTypes';
import { resolveTrailingStopLines } from './trailingStopLines';
import { useOrderLinesRenderer } from './useOrderLinesRenderer';
import { clearPriceTagBuffer, queuePriceTag } from './utils/priceTagBuffer';

vi.mock('@renderer/utils/canvas/priceTagUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/utils/canvas/priceTagUtils')>();
  return { ...actual, drawPriceTag: vi.fn(() => ({ width: 64, height: 18 })) };
});

import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';

const createHoveredOrderIdRef = (id: string | null) => ({ current: id });

describe('useOrderLinesRenderer', () => {
  let mockManager: CanvasManager;
  let mockCtx: CanvasRenderingContext2D;

  beforeEach(() => {
    mockCtx = {
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
      arcTo: vi.fn(), stroke: vi.fn(), fill: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), closePath: vi.fn(),
      rect: vi.fn(), clip: vi.fn(), setLineDash: vi.fn(), measureText: vi.fn(() => ({ width: 50 })),
      roundRect: vi.fn(), arc: vi.fn(), bezierCurveTo: vi.fn(), globalAlpha: 1,
      lineWidth: 1, strokeStyle: '', fillStyle: '', font: '', lineCap: 'butt', lineJoin: 'miter',
      textAlign: 'left' as CanvasTextAlign, textBaseline: 'alphabetic' as CanvasTextBaseline,
    } as unknown as CanvasRenderingContext2D;

    const mockKlines = [
      { openTime: 1000, closeTime: 2000, open: '100', high: '105', low: '95', close: '102', volume: '1000' },
    ];

    mockManager = {
      getContext: vi.fn(() => mockCtx),
      getDimensions: vi.fn(() => ({ width: 800, height: 600, chartWidth: 728, chartHeight: 575 })),
      getViewport: vi.fn(() => ({ start: 0, end: 5, klineWidth: 100 })),
      priceToY: vi.fn((price: number) => 300 - (price - 100) * 5),
      getKlines: vi.fn(() => mockKlines),
      indexToX: vi.fn((index: number) => index * 140),
      indexToCenterX: vi.fn((index: number) => index * 140 + 70),
      isFlipped: vi.fn(() => false),
    } as unknown as CanvasManager;
  });

  describe('renderOrderLines', () => {
    it('should not render when manager is null', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: null, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      result.current.renderOrderLines();
      expect(mockCtx.save).not.toHaveBeenCalled();
    });

    it('should not render when no orders and trading disabled', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: false, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      result.current.renderOrderLines();
      expect(mockCtx.save).not.toHaveBeenCalled();
    });

    it('should not render when trading is enabled but there is nothing to draw', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      result.current.renderOrderLines();
      expect(mockCtx.save).not.toHaveBeenCalled();
    });

    it('should drain buffered indicator price tags even when no orders or pending setups', () => {
      clearPriceTagBuffer(mockManager);
      vi.mocked(drawPriceTag).mockClear();
      queuePriceTag(mockManager, { priceText: '102.50', y: 280, fillColor: '#2196f3', width: 60 });

      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: false, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      result.current.renderOrderLines();

      expect(drawPriceTag).toHaveBeenCalledTimes(1);
      expect(vi.mocked(drawPriceTag).mock.calls[0]?.[0].priceText).toBe('102.50');
    });

    it('should render when backend executions provided', () => {
      const mockExecutions = [{
        id: 'exec-1',
        symbol: 'BTCUSDT',
        side: 'LONG' as const,
        entryPrice: '100',
        quantity: '1',
        stopLoss: '95',
        takeProfit: '110',
        status: 'open',
        setupType: 'test-setup',
      }];
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null), executions: mockExecutions }));
      result.current.renderOrderLines();
      expect(vi.mocked(mockCtx.fillText).mock.calls.map(([text]) => text)).toContain('L (1)');
    });
  });

  describe('the stop and the target of a position', () => {
    it('draws each line once', () => {
      const execution: BackendExecution = {
        id: 'exec-1', symbol: 'BTCUSDT', side: 'LONG', entryPrice: '100', quantity: '1',
        stopLoss: '95', takeProfit: '110', status: 'open', setupType: null,
      };
      const { result } = renderHook(() =>
        useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null), executions: [execution] }),
      );
      result.current.renderOrderLines();

      const linesAt = (price: number) => vi.mocked(mockCtx.moveTo).mock.calls.filter(([x, y]) => x === 0 && y === mockManager.priceToY(price));
      expect(linesAt(95)).toHaveLength(1);
      expect(linesAt(110)).toHaveLength(1);
    });
  });

  describe('hook return value', () => {
    it('should return render function and helper methods', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      expect(result.current.renderOrderLines).toBeTypeOf('function');
      expect(result.current.getClickedOrderId).toBeTypeOf('function');
      expect(result.current.getOrderAtPosition).toBeTypeOf('function');
      expect(result.current.getHoveredOrder).toBeTypeOf('function');
      expect(result.current.getSLTPAtPosition).toBeTypeOf('function');
    });
  });

  describe('getClickedOrderId', () => {
    it('should return null when no close button clicked', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      const clickedId = result.current.getClickedOrderId(0, 0);
      expect(clickedId).toBeNull();
    });
  });

  describe('trailing stop lines', () => {
    const CHART_WIDTH = 728;
    const X_INSIDE_THE_CLOSE_BUTTON = ORDER_LINE_LAYOUT.LABEL_PADDING + 1;
    const priceToY = (price: number): number => 300 - (price - 100) * 5;

    const openLong: BackendExecution = {
      id: 'exec-1',
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: '100',
      quantity: '1',
      stopLoss: null,
      takeProfit: null,
      status: 'open',
      setupType: null,
    };

    const longLine: TrailingStopLine = { side: 'LONG', entryPrice: 100, activationPrice: 118 };
    const secondLongLine: TrailingStopLine = { side: 'LONG', entryPrice: 110, activationPrice: 125 };
    const shortLine: TrailingStopLine = { side: 'SHORT', entryPrice: 100, activationPrice: 84 };

    const TAG_SPACE = ORDER_LINE_LAYOUT.LABEL_HEIGHT + ORDER_LINE_LAYOUT.LABEL_BORDER_WIDTH;
    const TOP_TAG_Y = TAG_SPACE / 2;
    const BOTTOM_TAG_Y = 575 - TAG_SPACE / 2;
    const trailingLabels = (): string[] => drawnLabels().filter((label) => label.startsWith('TS'));

    const renderWithLines = (trailingStopLines: TrailingStopLine[], execution: BackendExecution = openLong) => {
      vi.mocked(drawPriceTag).mockClear();
      const { result } = renderHook(() =>
        useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null), executions: [execution], trailingStopLines }),
      );
      result.current.renderOrderLines();
      return result.current;
    };

    const drawnLabels = (): string[] => vi.mocked(mockCtx.fillText).mock.calls.map(([text]) => text);
    const priceTagAt = (y: number): string | undefined => vi.mocked(drawPriceTag).mock.calls.find(([tag]) => tag.y === y)?.[0].priceText;
    const horizontalLineDrawnAt = (y: number): boolean =>
      vi.mocked(mockCtx.moveTo).mock.calls.some(([x, lineY]) => x === 0 && lineY === y) &&
      vi.mocked(mockCtx.lineTo).mock.calls.some(([x, lineY]) => x === CHART_WIDTH && lineY === y);

    it('draws the line, the label and the price tag at the activation price', () => {
      renderWithLines([longLine]);

      expect(horizontalLineDrawnAt(priceToY(118))).toBe(true);
      expect(drawnLabels()).toContain('TS (+18.0%)');
      expect(priceTagAt(priceToY(118))).toBe(formatChartPrice(118));
    });

    it('labels a SHORT with how far below the entry the trailing starts', () => {
      renderWithLines([shortLine]);

      expect(horizontalLineDrawnAt(priceToY(84))).toBe(true);
      expect(drawnLabels()).toContain('TS (-16.0%)');
      expect(priceTagAt(priceToY(84))).toBe(formatChartPrice(84));
    });

    it('asks to turn the trailing stop off when the X on the line is clicked', () => {
      const renderer = renderWithLines([longLine]);

      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(118))).toBe('ts-disable');
    });

    it('has no X where the line used to sit, at the entry times the level', () => {
      const renderer = renderWithLines([longLine]);

      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(90))).toBeNull();
    });

    it('draws no line, no label and no X when no execution trails', () => {
      const renderer = renderWithLines([]);

      expect(drawnLabels().filter((label) => label.startsWith('TS'))).toEqual([]);
      expect(horizontalLineDrawnAt(priceToY(118))).toBe(false);
      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(118))).toBeNull();
    });

    it('draws every line and asks to turn the trailing stop off from the X of any of them', () => {
      const renderer = renderWithLines([longLine, secondLongLine]);

      expect(drawnLabels().filter((label) => label.startsWith('TS'))).toEqual(['TS (+13.6%)', 'TS (+18.0%)']);
      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(118))).toBe('ts-disable');
      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(125))).toBe('ts-disable');
    });

    it.each([
      { edge: 'top', activationPrice: 500, tagY: TOP_TAG_Y },
      { edge: 'bottom', activationPrice: 10, tagY: BOTTOM_TAG_Y },
    ])('pins the tag with its X to the $edge edge, with no line and no price tag, when the level is past it', ({ activationPrice, tagY }) => {
      const renderer = renderWithLines([{ side: 'LONG', entryPrice: 100, activationPrice }]);

      expect(trailingLabels()).toHaveLength(1);
      expect(horizontalLineDrawnAt(priceToY(activationPrice))).toBe(false);
      expect(priceTagAt(priceToY(activationPrice))).toBeUndefined();
      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, tagY)).toBe('ts-disable');
    });

    it.each([
      { protection: 'stop loss', type: 'stopLoss' as const, edge: 'top', price: 158, activationPrice: 500 },
      { protection: 'take profit', type: 'takeProfit' as const, edge: 'top', price: 158, activationPrice: 500 },
      { protection: 'stop loss', type: 'stopLoss' as const, edge: 'bottom', price: 47, activationPrice: 10 },
      { protection: 'stop loss', type: 'stopLoss' as const, edge: 'top, with no level', price: 158, activationPrice: null },
    ])('leaves the X of a $protection tag at the $edge to the $protection', ({ type, price, activationPrice }) => {
      const renderer = renderWithLines([{ side: 'LONG', entryPrice: 100, activationPrice }], { ...openLong, [type]: String(price) });
      const clicksDownTheTags = Array.from({ length: 575 }, (_, y) => renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, y));

      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(price))).toBe(`sltp:${type}:exec-1`);
      expect(clicksDownTheTags.filter((target) => target === `sltp:${type}:exec-1`).length).toBeGreaterThanOrEqual(ORDER_LINE_LAYOUT.CLOSE_BUTTON_SIZE);
      expect(clicksDownTheTags).toContain('ts-disable');
    });

    it('leaves the actions button of an entry tag at the edge to the entry', () => {
      const renderer = renderWithLines([{ side: 'LONG', entryPrice: 158, activationPrice: 500 }], { ...openLong, entryPrice: '158' });

      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(158))).toBeNull();
      expect(renderer.getClickedPositionActions(X_INSIDE_THE_CLOSE_BUTTON, priceToY(158))).not.toBeNull();
    });

    it('shows the tag with its X in the top left corner, with no line, when there is no level', () => {
      const renderer = renderWithLines([{ side: 'LONG', entryPrice: 100, activationPrice: null }]);

      expect(trailingLabels()).toEqual(['TS']);
      expect(vi.mocked(mockCtx.setLineDash).mock.calls).not.toContainEqual([[6, 4]]);
      expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, TOP_TAG_Y)).toBe('ts-disable');
    });

    describe('for the executions and configs the chart reads', () => {
      const walletConfig: WalletTrailingConfig = {
        trailingStopEnabled: true,
        trailingActivationPercentLong: '0.9',
        trailingActivationPercentShort: '0.8',
        trailingActivationModeLong: 'auto',
        trailingActivationModeShort: 'auto',
      };
      const symbolOwnConfig: SymbolTrailingConfig = {
        useIndividualConfig: true,
        trailingStopEnabled: true,
        trailingActivationPercentLong: null,
        trailingActivationPercentShort: null,
        trailingActivationModeLong: null,
        trailingActivationModeShort: null,
        trailingActivationPriceLong: null,
        trailingActivationPriceShort: null,
        manualTrailingActivatedLong: false,
        manualTrailingActivatedShort: false,
      };
      const longWithTakeProfit: BackendExecution = { ...openLong, takeProfit: '120' };
      const shortWithTakeProfit: BackendExecution = { ...openLong, side: 'SHORT', takeProfit: '80' };

      const renderFor = (execution: BackendExecution, symbolConfig: SymbolTrailingConfig | null) =>
        renderWithLines(resolveTrailingStopLines({ executions: [execution], symbolConfig, walletConfig }));

      it('draws nothing for a position opened by hand on the wallet default', () => {
        const renderer = renderFor(longWithTakeProfit, null);

        expect(drawnLabels().filter((label) => label.startsWith('TS'))).toEqual([]);
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(118))).toBeNull();
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(90))).toBeNull();
      });

      it('draws a LONG in automatic mode at 90% of the way to the take profit', () => {
        const renderer = renderFor(longWithTakeProfit, symbolOwnConfig);

        expect(horizontalLineDrawnAt(priceToY(118))).toBe(true);
        expect(drawnLabels()).toContain('TS (+18.0%)');
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(118))).toBe('ts-disable');
      });

      it('draws a SHORT in automatic mode at 80% of the way to the take profit', () => {
        const renderer = renderFor(shortWithTakeProfit, symbolOwnConfig);

        expect(horizontalLineDrawnAt(priceToY(84))).toBe(true);
        expect(drawnLabels()).toContain('TS (-16.0%)');
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(84))).toBe('ts-disable');
      });

      it('draws the tag alone in automatic mode without a take profit', () => {
        const renderer = renderFor(openLong, symbolOwnConfig);

        expect(trailingLabels()).toEqual(['TS']);
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, TOP_TAG_Y)).toBe('ts-disable');
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(90))).toBeNull();
      });

      it('draws a LONG in manual mode at the entry times the symbol ratio', () => {
        const manualLong = { ...symbolOwnConfig, trailingActivationModeLong: 'manual' as const, trailingActivationPercentLong: '1.25' };

        const renderer = renderFor(openLong, manualLong);

        expect(horizontalLineDrawnAt(priceToY(125))).toBe(true);
        expect(drawnLabels()).toContain('TS (+25.0%)');
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(125))).toBe('ts-disable');
      });

      it('draws a SHORT in manual mode at the entry times the symbol ratio', () => {
        const manualShort = { ...symbolOwnConfig, trailingActivationModeShort: 'manual' as const, trailingActivationPercentShort: '0.75' };

        const renderer = renderFor({ ...openLong, side: 'SHORT' }, manualShort);

        expect(horizontalLineDrawnAt(priceToY(75))).toBe(true);
        expect(drawnLabels()).toContain('TS (-25.0%)');
        expect(renderer.getClickedOrderId(X_INSIDE_THE_CLOSE_BUTTON, priceToY(75))).toBe('ts-disable');
      });
    });
  });

  describe('getOrderAtPosition', () => {
    it('should return null when no order at position', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      const order = result.current.getOrderAtPosition(0, 0);
      expect(order).toBeNull();
    });
  });

  describe('getHoveredOrder', () => {
    it('should return null when no order hovered', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      const order = result.current.getHoveredOrder(0, 0);
      expect(order).toBeNull();
    });
  });

  describe('getSLTPAtPosition', () => {
    it('should return null when no SLTP at position', () => {
      const { result } = renderHook(() => useOrderLinesRenderer({ manager: mockManager, hasTradingEnabled: true, hoveredOrderIdRef: createHoveredOrderIdRef(null) }));
      const sltp = result.current.getSLTPAtPosition(0, 0);
      expect(sltp).toBeNull();
    });
  });
});
