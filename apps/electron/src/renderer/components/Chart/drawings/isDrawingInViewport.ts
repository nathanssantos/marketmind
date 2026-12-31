import type { Drawing, DrawingType } from '@marketmind/chart-studies';
import { getDrawingAnchors } from '@marketmind/chart-studies';

type HorizontalReach = 'own-width' | 'to-the-right' | 'everywhere';

const HORIZONTAL_REACH: Record<DrawingType, HorizontalReach> = {
  line: 'own-width',
  ruler: 'own-width',
  arrow: 'own-width',
  rectangle: 'own-width',
  ellipse: 'own-width',
  pencil: 'own-width',
  highlighter: 'own-width',
  verticalLine: 'own-width',
  area: 'to-the-right',
  priceRange: 'to-the-right',
  text: 'to-the-right',
  fibonacci: 'to-the-right',
  longPosition: 'to-the-right',
  shortPosition: 'to-the-right',
  ray: 'everywhere',
  trendLine: 'everywhere',
  channel: 'everywhere',
  pitchfork: 'everywhere',
  gannFan: 'everywhere',
  horizontalLine: 'everywhere',
};

interface VisibleRange {
  start: number;
  end: number;
}

const indicesOf = (drawing: Drawing): number[] =>
  ('points' in drawing ? drawing.points : getDrawingAnchors(drawing)).map(({ index }) => index);

export const isDrawingInViewport = (drawing: Drawing, { start, end }: VisibleRange): boolean => {
  const anchorIndices = indicesOf(drawing);
  if (anchorIndices.length === 0) return false;
  const reach = HORIZONTAL_REACH[drawing.type];
  if (reach === 'everywhere') return true;
  if (Math.min(...anchorIndices) > end) return false;
  return reach === 'to-the-right' || Math.max(...anchorIndices) + 1 >= start;
};
