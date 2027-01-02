import { describe, expect, it } from 'vitest';
import { GRID_MARGIN, SCREEN_ROWS, rowHeightToFill } from './layout';

const heightOfRows = (rows: number, rowHeight: number): number => rows * rowHeight + (rows - 1) * GRID_MARGIN[1];

describe('rowHeightToFill', () => {
  it.each([508, 768, 903, 980, 1288, 2068])('makes one screen of rows end at the bottom of a grid of %i px', (screenHeight) => {
    expect(heightOfRows(SCREEN_ROWS, rowHeightToFill(screenHeight))).toBeCloseTo(screenHeight, 6);
  });

  it('keeps the rows visible when the grid has almost no height', () => {
    expect(rowHeightToFill(0)).toBeGreaterThan(0);
  });
});
