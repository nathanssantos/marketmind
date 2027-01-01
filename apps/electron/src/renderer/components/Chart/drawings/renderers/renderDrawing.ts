import type { Drawing, DrawingType } from '@marketmind/chart-studies';
import { renderDrawingHandles } from '../drawingHandles';
import { renderLine } from './renderLine';
import { renderRectangle } from './renderRectangle';
import { renderPencil } from './renderPencil';
import { renderRuler } from './renderRuler';
import { renderArea } from './renderArea';
import { renderFibonacci } from './renderFibonacci';
import { renderArrow } from './renderArrow';
import { renderRay } from './renderRay';
import { renderHorizontalLine } from './renderHorizontalLine';
import { renderChannel } from './renderChannel';
import { renderTrendLine } from './renderTrendLine';
import { renderPriceRange } from './renderPriceRange';
import { renderVerticalLine } from './renderVerticalLine';
import { renderHighlighter } from './renderHighlighter';
import { renderEllipse } from './renderEllipse';
import { renderPitchfork } from './renderPitchfork';
import { renderGannFan } from './renderGannFan';
import { renderText } from './renderText';
import { renderPosition } from './renderPosition';
import type { DrawingToRender } from './drawingToRender';

type DrawingRenderers = { [T in DrawingType]: (context: DrawingToRender<Extract<Drawing, { type: T }>>) => void };

const DRAWING_RENDERERS: DrawingRenderers = {
  line: renderLine,
  rectangle: renderRectangle,
  pencil: renderPencil,
  highlighter: renderHighlighter,
  arrow: renderArrow,
  text: renderText,
  priceRange: renderPriceRange,
  ellipse: renderEllipse,
  ruler: renderRuler,
  area: renderArea,
  fibonacci: renderFibonacci,
  ray: renderRay,
  horizontalLine: renderHorizontalLine,
  verticalLine: renderVerticalLine,
  channel: renderChannel,
  trendLine: renderTrendLine,
  pitchfork: renderPitchfork,
  gannFan: renderGannFan,
  longPosition: renderPosition,
  shortPosition: renderPosition,
};

export const renderDrawing = (context: DrawingToRender): void => {
  const { ctx, drawing, mapper, isSelected } = context;
  if (!drawing.visible) return;
  const render = DRAWING_RENDERERS[drawing.type] as (context: DrawingToRender) => void;
  render(context);
  if (isSelected) renderDrawingHandles(ctx, drawing, mapper);
};
