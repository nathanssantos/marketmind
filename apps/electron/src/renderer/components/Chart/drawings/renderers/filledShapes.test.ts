import type { CoordinateMapper, FilledShapeDrawing } from '@marketmind/chart-studies';
import { describe, expect, it, vi } from 'vitest';
import { renderArea } from './renderArea';
import { renderChannel } from './renderChannel';
import { renderEllipse } from './renderEllipse';
import { renderPriceRange } from './renderPriceRange';
import { renderRectangle } from './renderRectangle';

const CHART = 1000;
const COLORS = { crosshair: '#111111', bullish: '#22c55e', bearish: '#ef4444' };
const mapper: CoordinateMapper = {
  priceToY: (price) => CHART - price,
  yToPrice: (y) => CHART - y,
  indexToX: (index) => index * 10,
  xToIndex: (x) => x / 10,
  indexToCenterX: (index) => index * 10,
  timeToIndex: () => -1,
  getKlineTime: () => undefined,
};

const paintOf = (type: FilledShapeDrawing['type'], extra: Partial<FilledShapeDrawing> = {}): { strokes: number; fillColors: string[] } => {
  const drawing = {
    id: 'd', type, symbol: 'BTCUSDT', interval: '1h', visible: true, locked: false, zIndex: 0, createdAt: 1, updatedAt: 1,
    startIndex: 10, startPrice: 300, endIndex: 30, endPrice: 500, widthIndex: 10, widthPrice: 600, ...extra,
  } as FilledShapeDrawing;
  const paint = { strokes: 0, fillColors: [] as string[] };
  const ctx = {
    fillStyle: '',
    fillRect: vi.fn(() => { paint.fillColors.push(ctx.fillStyle); }),
    fill: vi.fn(() => { paint.fillColors.push(ctx.fillStyle); }),
    strokeRect: vi.fn(() => { paint.strokes += 1; }),
    stroke: vi.fn(() => { paint.strokes += 1; }),
    measureText: () => ({ width: 10 }),
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    ellipse: vi.fn(), setLineDash: vi.fn(), fillText: vi.fn(),
  };
  const target = ctx as unknown as CanvasRenderingContext2D;
  if (drawing.type === 'rectangle') renderRectangle(target, drawing, mapper, false);
  if (drawing.type === 'ellipse') renderEllipse(target, drawing, mapper, false);
  if (drawing.type === 'area') renderArea(target, drawing, mapper, false, COLORS);
  if (drawing.type === 'priceRange') renderPriceRange(target, drawing, mapper, false);
  if (drawing.type === 'channel') renderChannel(target, drawing, mapper, false, CHART, CHART);
  return paint;
};

const LABEL_BACKGROUND = 'rgba(0, 0, 0, 0.7)';
const shapeFillsOf = (paint: { fillColors: string[] }): string[] => paint.fillColors.filter((color) => color !== LABEL_BACKGROUND);

describe.each<FilledShapeDrawing['type']>(['rectangle', 'ellipse', 'area', 'priceRange', 'channel'])('%s', (type) => {
  it('draws the border and the background by default', () => {
    const paint = paintOf(type);
    expect(paint.strokes).toBeGreaterThan(0);
    expect(shapeFillsOf(paint)).toHaveLength(1);
  });

  it('draws only the background when the border is removed', () => {
    const paint = paintOf(type, { onlyPart: 'fill' });
    expect(paint.strokes).toBe(0);
    expect(shapeFillsOf(paint)).toHaveLength(1);
  });

  it('draws only the border when the background is removed', () => {
    const paint = paintOf(type, { onlyPart: 'border' });
    expect(paint.strokes).toBeGreaterThan(0);
    expect(shapeFillsOf(paint)).toHaveLength(0);
  });

  it('paints the background with the chosen colour', () => {
    expect(shapeFillsOf(paintOf(type, { color: '#a855f7' }))[0]).toContain('rgba(168, 85, 247');
  });
});
