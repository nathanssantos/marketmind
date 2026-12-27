import { ORDER_LINE_LAYOUT } from '@shared/constants';
import { describe, expect, it } from 'vitest';
import type { TrailingStopLine } from './orderLineTypes';
import type { DrawnTag } from './trailingStopTags';
import { layOutTrailingStopTags } from './trailingStopTags';

const CHART_HEIGHT = 200;
const TAG_SPACE = ORDER_LINE_LAYOUT.LABEL_HEIGHT + ORDER_LINE_LAYOUT.LABEL_BORDER_WIDTH;
const TOP_TAG_Y = TAG_SPACE / 2;
const BOTTOM_TAG_Y = CHART_HEIGHT - TAG_SPACE / 2;

const long = (activationPrice: number | null): TrailingStopLine => ({ side: 'LONG', entryPrice: 100, activationPrice });
const short = (activationPrice: number | null): TrailingStopLine => ({ side: 'SHORT', entryPrice: 100, activationPrice });

const layOut = (lines: TrailingStopLine[], priceToY = (price: number): number => CHART_HEIGHT - price, drawnTags: DrawnTag[] = []) =>
  layOutTrailingStopTags({ lines, priceToY, chartHeight: CHART_HEIGHT, drawnTags });

const drawnTagAt = (centerY: number): DrawnTag => ({ y: centerY - ORDER_LINE_LAYOUT.LABEL_HEIGHT / 2, height: ORDER_LINE_LAYOUT.LABEL_HEIGHT });

describe('layOutTrailingStopTags', () => {
  it('keeps the tag on its level while the level is visible', () => {
    expect(layOut([long(120)])).toEqual([{ line: long(120), levelY: 80, isLevelVisible: true, tagY: 80 }]);
  });

  it.each([
    { edge: 'top', price: 900, tagY: TOP_TAG_Y },
    { edge: 'bottom', price: -900, tagY: BOTTOM_TAG_Y },
  ])('pins the tag to the $edge edge when the level is past it', ({ price, tagY }) => {
    expect(layOut([long(price)])).toEqual([{ line: long(price), levelY: CHART_HEIGHT - price, isLevelVisible: false, tagY }]);
  });

  it('pins to the other edge on a flipped chart', () => {
    const [tag] = layOut([long(900)], (price) => price);

    expect(tag?.tagY).toBe(BOTTOM_TAG_Y);
  });

  it('puts the tag of a line without a level at the top', () => {
    expect(layOut([long(null)])).toEqual([{ line: long(null), levelY: null, isLevelVisible: false, tagY: TOP_TAG_Y }]);
  });

  it.each([
    { where: 'both without a level', lines: [long(null), short(null)] },
    { where: 'both past the top', lines: [long(900), short(500)] },
    { where: 'both past the bottom', lines: [long(-900), short(-500)] },
    { where: 'both on the same visible level', lines: [long(120), short(120)] },
    { where: 'both visible against the bottom', lines: [long(2), short(1)] },
    { where: 'both visible just above the bottom', lines: [long(15), short(12)] },
    { where: 'one without a level and one visible at the top', lines: [long(null), short(195)] },
  ])('keeps the tags of two sides apart and inside the chart: $where', ({ lines }) => {
    const [first, second] = layOut(lines).map(({ tagY }) => tagY);

    expect(second! - first!).toBeGreaterThanOrEqual(TAG_SPACE);
    expect(first).toBeGreaterThanOrEqual(TOP_TAG_Y);
    expect(second).toBeLessThanOrEqual(BOTTOM_TAG_Y);
  });

  it.each([
    { where: 'one at the top edge', price: 900, centers: [10] },
    { where: 'two in a row at the top edge', price: 900, centers: [10, 30] },
    { where: 'one just below the top edge', price: 900, centers: [25] },
    { where: 'one at the bottom edge', price: -900, centers: [CHART_HEIGHT - 10] },
    { where: 'one at the top edge, for a line without a level', price: null, centers: [10] },
  ])('moves a pinned tag past the tags already drawn: $where', ({ price, centers }) => {
    const [tag] = layOut([long(price)], undefined, centers.map(drawnTagAt));

    for (const center of centers) expect(Math.abs(tag!.tagY - center)).toBeGreaterThanOrEqual(ORDER_LINE_LAYOUT.LABEL_HEIGHT);
    expect(tag!.tagY).toBeGreaterThanOrEqual(TOP_TAG_Y);
    expect(tag!.tagY).toBeLessThanOrEqual(BOTTOM_TAG_Y);
  });

  it('stays at the edge when the tags already drawn leave no free space', () => {
    const [tag] = layOut([long(900)], undefined, [{ y: 0, height: CHART_HEIGHT }]);

    expect(tag?.tagY).toBe(TOP_TAG_Y);
  });

  it('keeps a visible tag on its level beside a tag already drawn there', () => {
    const [tag] = layOut([long(120)], undefined, [drawnTagAt(80)]);

    expect(tag?.tagY).toBe(80);
  });

  it('pins one tag per side to an edge, the one of the nearest level', () => {
    const lines = [long(900), long(500), short(700), long(-300)];

    expect(layOut(lines).map(({ line }) => line)).toEqual(expect.arrayContaining([long(500), short(700), long(-300)]));
    expect(layOut(lines)).toHaveLength(3);
  });
});
