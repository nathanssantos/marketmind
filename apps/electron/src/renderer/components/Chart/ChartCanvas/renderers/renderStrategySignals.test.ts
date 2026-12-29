import type { ArmingLevel, StrategySignal } from '@marketmind/trading-core';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { describe, expect, it, vi } from 'vitest';
import { renderArmingLevels, renderStrategySignals, type StrategySignalDraw } from './renderStrategySignals';

const CHART_HEIGHT = 200;
const klines = Array.from({ length: 10 }, (_, openTime) => ({ openTime, open: '100', close: '100', high: '110', low: '90' }));
const indexByOpenTime = new Map(klines.map(({ openTime }, index) => [openTime, index]));
const colors = { bullish: 'green', bearish: 'red', axisLabel: 'gray' } as ChartThemeColors;

const managerWith = (isFlipped = false): CanvasManager =>
  ({
    getDimensions: () => ({ chartWidth: 100, chartHeight: CHART_HEIGHT }),
    getKlines: () => klines,
    isFlipped: () => isFlipped,
    indexToCenterX: (index: number) => index * 10,
    priceToY: (price: number) => (isFlipped ? price : CHART_HEIGHT - price),
  }) as unknown as CanvasManager;

const recordingContext = () => {
  const strokes: string[] = [];
  const texts: Array<{ text: string; y: number }> = [];
  const ctx = {
    strokeStyle: '',
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    setLineDash: vi.fn(),
    fillRect: vi.fn(),
    measureText: () => ({ width: 50 }),
    stroke: () => strokes.push(ctx.strokeStyle),
    fillText: (text: string, _x: number, y: number) => texts.push({ text, y }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, raw: ctx, strokes, texts };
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

const draw = (signals: StrategySignal[], isFlipped = false) => {
  const recorded = recordingContext();
  const draws: StrategySignalDraw[] = [];
  renderStrategySignals({ ctx: recorded.ctx, manager: managerWith(isFlipped), colors }, { signals, indexByOpenTime, draws });
  return { ...recorded, draws };
};

describe('renderStrategySignals', () => {
  it('draws stop, target and a green line for a winning trade', () => {
    expect(draw([trade()]).strokes).toEqual(['red', 'green', 'green']);
  });

  it('draws a red line for a losing trade', () => {
    expect(draw([trade({ takeProfit: null, exitPrice: 95, exitReason: 'stop', resultR: -1 })]).strokes).toEqual(['red', 'red']);
  });

  it('keeps an open trade neutral and without an exit dot', () => {
    const { strokes, raw } = draw([trade({ exitTime: null, exitPrice: null, exitReason: null, resultR: null })]);
    expect(strokes).toEqual(['red', 'green', 'gray']);
    expect(raw.arc).not.toHaveBeenCalled();
  });

  it('puts buys under the low and sells over the high', () => {
    const [buy, sell] = draw([trade(), trade({ direction: 'SHORT' })]).draws;
    expect(buy?.y).toBeGreaterThan(CHART_HEIGHT - 90);
    expect(sell?.y).toBeLessThan(CHART_HEIGHT - 110);
  });

  it('keeps the arrow outside the candle on a flipped chart', () => {
    const [buy] = draw([trade()], true).draws;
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
  const drawArming = (arming: ArmingLevel[]) => {
    const recorded = recordingContext();
    renderArmingLevels(
      { ctx: recorded.ctx, manager: managerWith(), colors },
      { arming, labelOf: ({ strategyId }, price) => `${strategyId} ${price}` },
    );
    return recorded;
  };

  it('writes the price that arms each direction', () => {
    const { texts, strokes } = drawArming([
      { strategyId: 'a', direction: 'LONG', closePrice: 150 },
      { strategyId: 'a', direction: 'SHORT', closePrice: 120 },
    ]);
    expect(texts.map(({ text }) => text)).toEqual(['a 120.00', 'a 150.00']);
    expect(strokes).toEqual(['red', 'green']);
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
