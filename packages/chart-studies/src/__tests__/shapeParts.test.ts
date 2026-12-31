import { describe, expect, it } from 'vitest';
import { deserializeDrawingData, serializeDrawingData } from '../serialization';
import { isFilledShape, showsPart, togglePart } from '../shapeParts';
import type { Drawing, DrawingType, FilledShapeDrawing } from '../types';

const base = { id: 'd', symbol: 'BTCUSDT', interval: '1h', visible: true, locked: false, zIndex: 0, createdAt: 1, updatedAt: 1 };
const shape = (type: DrawingType, extra: object = {}): FilledShapeDrawing =>
  ({ ...base, type, startIndex: 0, startPrice: 1, endIndex: 5, endPrice: 2, widthIndex: 3, widthPrice: 4, ...extra }) as FilledShapeDrawing;
const FILLED: DrawingType[] = ['rectangle', 'ellipse', 'area', 'priceRange', 'channel'];

describe('shape parts', () => {
  it.each(FILLED)('%s has a border and a fill', (type) => {
    expect(isFilledShape(shape(type) as Drawing)).toBe(true);
  });

  it.each<DrawingType>(['line', 'pitchfork', 'fibonacci', 'longPosition', 'text'])('%s has no separate border and fill', (type) => {
    expect(isFilledShape(shape(type) as Drawing)).toBe(false);
  });

  it('shows both parts until one is removed', () => {
    expect([showsPart({}, 'border'), showsPart({}, 'fill')]).toEqual([true, true]);
  });

  it('removes one part and brings it back', () => {
    const withoutBorder = togglePart({}, 'border');
    expect(withoutBorder).toBe('fill');
    expect(togglePart({ onlyPart: withoutBorder }, 'border')).toBeUndefined();
  });

  it('never removes the last visible part, whatever the order of the clicks', () => {
    const clicks = ['border', 'fill', 'fill', 'border', 'border', 'fill', 'border', 'fill'] as const;
    let onlyPart: 'border' | 'fill' | undefined;
    for (const part of clicks) {
      onlyPart = togglePart({ onlyPart }, part);
      expect(showsPart({ onlyPart }, 'border') || showsPart({ onlyPart }, 'fill')).toBe(true);
    }
    expect(togglePart({ onlyPart: 'fill' }, 'fill')).toBe('fill');
    expect(togglePart({ onlyPart: 'border' }, 'border')).toBe('border');
  });

  it.each(FILLED)('keeps the choice of a %s after saving and loading', (type) => {
    const saved = serializeDrawingData(shape(type, { onlyPart: 'border' }));
    expect(deserializeDrawingData(type, saved, base)).toMatchObject({ onlyPart: 'border' });
  });

  it('ignores an unknown saved choice instead of hiding the drawing', () => {
    const loaded = deserializeDrawingData('rectangle', JSON.stringify({ startIndex: 0, startPrice: 1, endIndex: 5, endPrice: 2, onlyPart: 'none' }), base);
    expect(loaded).not.toHaveProperty('onlyPart');
  });
});
