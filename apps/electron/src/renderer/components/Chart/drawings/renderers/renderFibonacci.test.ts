import { describe, expect, it, vi } from 'vitest';
import type { CoordinateMapper, FibonacciDrawing } from '@marketmind/chart-studies';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';

vi.mock('@renderer/utils/canvas/canvasHelpers', () => ({
  resolveDrawingIndex: (storedIndex: number) => storedIndex,
}));

import { renderFibonacci } from './renderFibonacci';

const KEY_LEVEL_COLOR = 'rgb(240, 240, 240)';
const GOLDEN_COLOR = 'rgb(255, 200, 0)';
const LEVEL_COLORS = {
  level0: 'rgb(1, 0, 0)',
  level236: 'rgb(2, 0, 0)',
  level382: 'rgb(3, 0, 0)',
  level50: 'rgb(4, 0, 0)',
  level618: 'rgb(5, 0, 0)',
  level786: 'rgb(6, 0, 0)',
  level100: 'rgb(7, 0, 0)',
};

const mapper: CoordinateMapper = {
  priceToY: (price: number) => 1000 - price,
  yToPrice: (y: number) => 1000 - y,
  indexToX: (index: number) => index * 10,
  xToIndex: (x: number) => x / 10,
  indexToCenterX: (index: number) => index * 10,
  timeToIndex: () => -1,
  getKlineTime: () => undefined,
};

const colors = {
  fibonacci: LEVEL_COLORS,
  drawing: { fibKeyLevel: KEY_LEVEL_COLOR, fibGolden: GOLDEN_COLOR },
} as unknown as ChartThemeColors;

const drawing: FibonacciDrawing = {
  id: 'fib-1',
  type: 'fibonacci',
  symbol: 'BTCUSDT',
  interval: '1h',
  createdAt: 0,
  updatedAt: 0,
  visible: true,
  locked: false,
  zIndex: 0,
  swingLowIndex: 10,
  swingLowPrice: 100,
  swingHighIndex: 40,
  swingHighPrice: 200,
  direction: 'up',
  levels: [
    { level: 0, label: '0.0%', price: 100 },
    { level: 0.236, label: '23.6%', price: 123.6 },
    { level: 0.382, label: '38.2%', price: 138.2 },
    { level: 0.5, label: '50.0%', price: 150 },
    { level: 0.618, label: '61.8%', price: 161.8 },
    { level: 0.786, label: '78.6%', price: 178.6 },
    { level: 1, label: '100.0%', price: 200 },
    { level: 1.618, label: '161.8%', price: 261.8 },
  ],
};

interface DrawnFibonacci {
  labels: Map<string, { color: string; y: number }>;
  lines: Array<{ color: string; y: number }>;
}

const draw = (shape: FibonacciDrawing): DrawnFibonacci => {
  const labels: DrawnFibonacci['labels'] = new Map();
  const lines: DrawnFibonacci['lines'] = [];
  let cursor = { x: 0, y: 0 };
  let isHorizontal = false;
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn((x: number, y: number) => { cursor = { x, y }; }),
    lineTo: vi.fn((_x: number, y: number) => {
      isHorizontal = y === cursor.y;
      cursor = { x: cursor.x, y };
    }),
    stroke: vi.fn(() => {
      if (isHorizontal) lines.push({ color: ctx.strokeStyle, y: cursor.y });
    }),
    fill: vi.fn(),
    arc: vi.fn(),
    setLineDash: vi.fn(),
    fillText: vi.fn((text: string, _x: number, y: number) => {
      labels.set(text.split(' ')[0] ?? text, { color: ctx.fillStyle, y });
    }),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
  };
  renderFibonacci({
    ctx: ctx as unknown as CanvasRenderingContext2D,
    drawing: shape,
    mapper,
    isSelected: false,
    chartHeight: 1000,
    chartWidth: 800,
    colors,
    barsLabel: 'bars',
    getRiskContext: () => null,
  });
  return { labels, lines };
};

const downwardLeg: FibonacciDrawing = {
  ...drawing,
  swingHighIndex: 10,
  swingLowIndex: 40,
  direction: 'down',
  levels: [
    { level: 0, label: '0.0%', price: 200 },
    { level: 0.382, label: '38.2%', price: 161.8 },
    { level: 1, label: '100.0%', price: 100 },
  ],
};

const lineAtPrice = ({ lines }: DrawnFibonacci, price: number) => lines.find(({ y }) => Math.abs(y - mapper.priceToY(price)) < 1e-6);

describe('renderFibonacci levels', () => {
  it('highlights 0% and 100% with the key-level color', () => {
    const { labels } = draw(drawing);
    expect(labels.get('0.0%')?.color).toBe(KEY_LEVEL_COLOR);
    expect(labels.get('100.0%')?.color).toBe(KEY_LEVEL_COLOR);
  });

  it('draws the secondary levels with their own colors', () => {
    const { labels } = draw(drawing);
    expect(labels.get('50.0%')?.color).toBe(LEVEL_COLORS.level50);
    expect(labels.get('23.6%')?.color).toBe(LEVEL_COLORS.level236);
    expect(labels.get('61.8%')?.color).toBe(LEVEL_COLORS.level618);
    expect(labels.get('78.6%')?.color).toBe(LEVEL_COLORS.level786);
  });

  it('draws 161.8% and 38.2% in gold', () => {
    const { labels } = draw(drawing);
    expect(labels.get('161.8%')?.color).toBe(GOLDEN_COLOR);
    expect(labels.get('38.2%')?.color).toBe(GOLDEN_COLOR);
  });

  it.each([
    ['upward', drawing, 135],
    ['downward', downwardLeg, 165],
  ])('closes the golden zone of a saved %s leg with a gold line at 35%% that has no label', (_leg, shape, price) => {
    const drawn = draw(shape);

    expect(lineAtPrice(drawn, price)?.color).toBe(GOLDEN_COLOR);
    expect(drawn.lines).toHaveLength(shape.levels.length + 1);
    expect(drawn.labels.size).toBe(shape.levels.length);
  });

  it.each([
    ['upward', drawing],
    ['downward', downwardLeg],
  ])('keeps the 38.2%% label of a %s leg out of the golden zone', (_leg, shape) => {
    const drawn = draw(shape);
    const label = drawn.labels.get('38.2%')!;
    const start = mapper.priceToY(shape.levels.find(({ level }) => level === 0.382)!.price);
    const end = drawn.lines.at(-1)!.y;

    expect(Math.sign(label.y - start)).toBe(-Math.sign(end - start));
  });

  it('draws no golden zone when the leg has no height', () => {
    const { lines } = draw({ ...drawing, swingHighPrice: drawing.swingLowPrice, levels: [] });

    expect(lines.filter(({ color }) => color === GOLDEN_COLOR)).toHaveLength(0);
  });
});
