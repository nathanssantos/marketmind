import type { Kline } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { describe, expect, it, vi } from 'vitest';
import { createTimeScaleRenderer } from './TimeScaleRenderer';

const QUARTER_HOUR_MS = 15 * 60 * 1000;
const CHART_WIDTH = 1_500;
const CHART_HEIGHT = 800;
const CHARACTER_WIDTH = 6;
const MIN_GAP = 12;

const klinesOf = (count: number): Kline[] => {
  const first = new Date(2025, 10, 1).getTime();
  return Array.from({ length: count }, (_, index) => {
    const openTime = first + index * QUARTER_HOUR_MS;
    return {
      openTime, closeTime: openTime + QUARTER_HOUR_MS - 1, open: '1', high: '1', low: '1', close: '1', volume: '1',
      quoteVolume: '1', trades: 1, takerBuyBaseVolume: '1', takerBuyQuoteVolume: '1',
    };
  });
};

const drawLabels = (klines: Kline[], start: number, end: number) => {
  const drawn: Array<{ text: string; x: number }> = [];
  const measureText = vi.fn((text: string) => ({ width: text.length * CHARACTER_WIDTH }));
  const ctx = {
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), setLineDash: vi.fn(),
    fillText: (text: string, x: number) => drawn.push({ text, x }),
    measureText,
  } as unknown as CanvasRenderingContext2D;
  const widthPerKline = CHART_WIDTH / (end - start);
  const manager = {
    getKlines: () => klines,
    getViewport: () => ({ start, end }),
    indexToCenterX: (index: number) => (index - start + 0.5) * widthPerKline,
  } as unknown as CanvasManager;
  createTimeScaleRenderer({ labelColor: '#fff', axisLineColor: '#fff', minLabelGap: MIN_GAP })(ctx, manager, CHART_HEIGHT, CHART_WIDTH);
  return { drawn: drawn.sort((a, b) => a.x - b.x), measureText };
};

describe('time scale labels', () => {
  it('keeps the labels apart and inside the chart at every zoom', () => {
    const klines = klinesOf(6_000);

    for (const visible of [20, 100, 700, 5_900]) {
      const { drawn } = drawLabels(klines, 50, 50 + visible);
      const ranges = drawn.map(({ text, x }) => ({ left: x - (text.length * CHARACTER_WIDTH) / 2, right: x + (text.length * CHARACTER_WIDTH) / 2 }));

      expect(drawn.length).toBeGreaterThan(5);
      expect(ranges[0]!.left).toBeGreaterThanOrEqual(0);
      expect(ranges.at(-1)!.right).toBeLessThanOrEqual(CHART_WIDTH);
      ranges.slice(1).forEach(({ left }, index) => expect(left - ranges[index]!.right).toBeGreaterThan(MIN_GAP));
    }
  });

  it('prefers the turn of a month and of a year over the days around them', () => {
    const { drawn } = drawLabels(klinesOf(8_000), 1_000, 8_000);

    expect(drawn.map(({ text }) => text)).toEqual(expect.arrayContaining(['Dec', '2026']));
  });

  it('labels the empty space after the last candle', () => {
    const { drawn } = drawLabels(klinesOf(100), 60, 140);

    expect(drawn.some(({ x }) => x > CHART_WIDTH / 2)).toBe(true);
  });

  it('measures only the labels that can fit when thousands of candles are visible', () => {
    const { measureText } = drawLabels(klinesOf(9_000), 0, 9_000);

    expect(measureText.mock.calls.length).toBeLessThan(200);
  });
});
