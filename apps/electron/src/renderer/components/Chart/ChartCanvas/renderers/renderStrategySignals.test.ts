import type { ArmingLevel, StrategySignal } from '@marketmind/trading-core';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { describe, expect, it, vi } from 'vitest';
import {
  findMarkAt,
  renderArmingLevels,
  renderStrategySignals,
  type StrategyMark,
  type StrategySignalDraw,
} from './renderStrategySignals';

const CHART_HEIGHT = 200;
const klines = Array.from({ length: 10 }, (_, openTime) => ({ openTime, open: '100', close: '100', high: '110', low: '90' }));
const indexByOpenTime = new Map(klines.map(({ openTime }, index) => [openTime, index]));
const colors = { bullish: 'green', bearish: 'red', axisLabel: 'gray', background: 'black' } as ChartThemeColors;

const managerWith = (isFlipped = false): CanvasManager =>
  ({
    getDimensions: () => ({ chartWidth: 100, chartHeight: CHART_HEIGHT }),
    getKlines: () => klines,
    getViewport: () => ({ start: 0, end: 10, klineWidth: 8 }),
    isFlipped: () => isFlipped,
    indexToCenterX: (index: number) => index * 10,
    priceToY: (price: number) => (isFlipped ? price : CHART_HEIGHT - price),
  }) as unknown as CanvasManager;

const recordingContext = () => {
  const strokes: string[] = [];
  const texts: Array<{ text: string; x: number; y: number }> = [];
  const lines: Array<{ color: string; fromX: number; toX: number }> = [];
  let from = 0;
  const ctx = {
    strokeStyle: '',
    beginPath: vi.fn(),
    moveTo: (x: number) => { from = x; },
    lineTo: vi.fn((toX: number) => { lines.push({ color: ctx.strokeStyle, fromX: from, toX }); }),
    roundRect: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    setLineDash: vi.fn(),
    fillRect: vi.fn(),
    measureText: () => ({ width: 50 }),
    stroke: () => strokes.push(ctx.strokeStyle),
    fillText: (text: string, x: number, y: number) => texts.push({ text, x, y }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, raw: ctx, strokes, texts, lines };
};

const trade = (overrides: Partial<StrategySignal> = {}): StrategySignal => ({
  id: 'x',
  strategyId: 'a',
  direction: 'LONG',
  signalTime: 2,
  entryTime: 3,
  entryPrice: 100,
  stopLoss: 95,
  takeProfit: 110,
  exitTime: 5,
  exitPrice: 110,
  exitReason: 'target',
  resultR: 2,
  ...overrides,
});

const draw = (signals: StrategySignal[], { isFlipped = false, selectedId = null }: { isFlipped?: boolean; selectedId?: string | null } = {}) => {
  const recorded = recordingContext();
  const draws: StrategySignalDraw[] = [];
  const marks: StrategyMark[] = [];
  renderStrategySignals({ ctx: recorded.ctx, manager: managerWith(isFlipped), colors }, { signals, indexByOpenTime, draws, marks, selectedId });
  return { ...recorded, draws, marks };
};

describe('renderStrategySignals', () => {
  it('outlines the candle that gave the signal, wick included, without writing on the chart', () => {
    const { raw, strokes, texts } = draw([trade()]);
    const [x, y, width, height] = raw.roundRect.mock.calls[0] as number[];
    expect(raw.roundRect).toHaveBeenCalledTimes(1);
    expect(x).toBeLessThan(20 - 4);
    expect((x ?? 0) + (width ?? 0)).toBeGreaterThan(20 + 4);
    expect(y).toBeLessThan(CHART_HEIGHT - 110);
    expect((y ?? 0) + (height ?? 0)).toBeGreaterThan(CHART_HEIGHT - 90);
    expect(strokes).toEqual(['green']);
    expect(texts).toEqual([]);
  });

  it('paints a band of the whole chart height behind the signal candle', () => {
    const [x, y, width, height] = draw([trade()]).raw.fillRect.mock.calls[0] as number[];
    expect([y, height]).toEqual([0, CHART_HEIGHT]);
    expect((x ?? 0) + (width ?? 0) / 2).toBe(20);
  });

  it('draws entry, stop and target only for the selected signal', () => {
    expect(draw([trade()], { selectedId: 'other' }).strokes).toEqual(['green']);
    expect(draw([trade()], { selectedId: 'x' }).strokes).toEqual(['gray', 'red', 'green', 'green']);
  });

  it('shows the exit of the selected trade only after it closed', () => {
    expect(draw([trade()], { selectedId: 'x' }).raw.arc).toHaveBeenCalledTimes(1);
    const open = trade({ exitTime: null, exitPrice: null, exitReason: null, resultR: null });
    expect(draw([open], { selectedId: 'x' }).raw.arc).not.toHaveBeenCalled();
  });

  it('marks the candle and its arrow with the strategy to show on hover', () => {
    const { marks, draws } = draw([trade()]);
    const [arrow] = draws;
    expect(findMarkAt(marks, 20, CHART_HEIGHT - 100)?.strategyIds).toEqual(['a']);
    expect(findMarkAt(marks, arrow?.x ?? 0, arrow?.y ?? 0)?.strategyIds).toEqual(['a']);
    expect(findMarkAt(marks, 40, CHART_HEIGHT - 100)).toBeNull();
    expect(findMarkAt(marks, 20, 10)).toBeNull();
  });

  it('joins every strategy of the same candle in one mark', () => {
    const { marks, draws, raw } = draw(['a', 'b', 'c'].map((strategyId) => trade({ strategyId })));
    expect(marks.map(({ strategyIds }) => strategyIds)).toEqual([['a', 'b', 'c']]);
    expect(findMarkAt(marks, draws[2]?.x ?? 0, draws[2]?.y ?? 0)).toBe(marks[0]);
    expect(raw.roundRect).toHaveBeenCalledTimes(1);
  });

  it('puts buys under the low and sells over the high', () => {
    const [buy, sell] = draw([trade(), trade({ direction: 'SHORT' })]).draws;
    expect(buy?.y).toBeGreaterThan(CHART_HEIGHT - 90);
    expect(sell?.y).toBeLessThan(CHART_HEIGHT - 110);
  });

  it('keeps the arrow outside the candle on a flipped chart', () => {
    const [buy] = draw([trade()], { isFlipped: true }).draws;
    expect(buy?.y).toBeLessThan(90);
  });

  it('separates two arrows on the same candle', () => {
    const [first, second] = draw([trade(), trade({ strategyId: 'b' })]).draws;
    expect((second?.y ?? 0) - (first?.y ?? 0)).toBeGreaterThan(10);
  });

  it('skips a signal older than the loaded candles', () => {
    expect(draw([trade({ signalTime: -50 })]).draws).toEqual([]);
  });
});

describe('renderArmingLevels', () => {
  const nameAndPrice = ({ strategyId }: ArmingLevel, price: string): string => `${strategyId} ${price}`;
  const drawArming = (arming: ArmingLevel[], labelOf = nameAndPrice) => {
    const recorded = recordingContext();
    const marks: StrategyMark[] = [];
    renderArmingLevels(
      { ctx: recorded.ctx, manager: managerWith(), colors },
      { arming, marks, labelOf },
    );
    return { ...recorded, marks };
  };

  it('writes the price that arms each direction', () => {
    const { texts, strokes } = drawArming([
      { strategyId: 'a', direction: 'LONG', closePrice: 150 },
      { strategyId: 'a', direction: 'SHORT', closePrice: 120 },
    ]);
    expect(texts.map(({ text }) => text)).toEqual(['a 120.00', 'a 150.00']);
    expect(strokes).toEqual(['red', 'green']);
  });

  it('stays to the right of the last candle instead of crossing the chart', () => {
    const { lines } = drawArming([{ strategyId: 'a', direction: 'LONG', closePrice: 150 }]);
    expect(lines).toHaveLength(1);
    expect((lines[0]?.toX ?? 0) - (lines[0]?.fromX ?? 0)).toBeLessThan(40);
  });

  it('marks the text with the strategy to show on hover', () => {
    const { marks, texts } = drawArming([{ strategyId: 'a', direction: 'LONG', closePrice: 150 }]);
    expect(findMarkAt(marks, texts[0]?.x ?? 0, texts[0]?.y ?? 0)?.strategyIds).toEqual(['a']);
  });

  it('writes one text for the strategies that arm at the same price and names them all on hover', () => {
    const { texts, strokes, marks } = drawArming(
      [
        { strategyId: 'a', direction: 'LONG', closePrice: 150 },
        { strategyId: 'b', direction: 'LONG', closePrice: 150 },
      ],
      (_level, price) => `Buy arms above ${price}`,
    );
    expect(texts).toHaveLength(1);
    expect(strokes).toHaveLength(1);
    expect(marks.map(({ strategyIds }) => strategyIds)).toEqual([['a', 'b']]);
  });

  it('separates the texts of close prices', () => {
    const [lower, upper] = drawArming([
      { strategyId: 'a', direction: 'LONG', closePrice: 100 },
      { strategyId: 'b', direction: 'LONG', closePrice: 101 },
    ]).texts;
    expect((lower?.y ?? 0) - (upper?.y ?? 0)).toBeGreaterThanOrEqual(14);
  });

  it('skips a price outside the visible range', () => {
    expect(drawArming([{ strategyId: 'a', direction: 'LONG', closePrice: 900 }]).texts).toEqual([]);
  });
});
