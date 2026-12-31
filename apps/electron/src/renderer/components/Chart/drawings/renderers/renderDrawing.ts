import type { CoordinateMapper, Drawing, DrawingType, LongPositionDrawing, ShortPositionDrawing } from '@marketmind/chart-studies';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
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
import { renderPosition, type TicketButtonRef, type PositionRiskContext } from './renderPosition';

export interface DrawingFrame {
  ctx: CanvasRenderingContext2D;
  mapper: CoordinateMapper;
  chartWidth: number;
  chartHeight: number;
  colors: { bullish: string; bearish: string; crosshair: string };
  themeColors: ChartThemeColors;
  barsLabel: string;
  getRiskContext: (entryPrice: number, stopLossPrice: number) => PositionRiskContext | null;
}

interface DrawingToRender<D extends Drawing = Drawing> extends DrawingFrame {
  drawing: D;
  isSelected: boolean;
  ticketButton?: TicketButtonRef;
}

type DrawingRenderers = { [T in DrawingType]: (context: DrawingToRender<Extract<Drawing, { type: T }>>) => void };

const renderPositionDrawing = ({ ctx, drawing, mapper, isSelected, chartWidth, ticketButton, getRiskContext }: DrawingToRender<LongPositionDrawing | ShortPositionDrawing>): void =>
  renderPosition(ctx, drawing, mapper, isSelected, chartWidth, ticketButton, getRiskContext(drawing.entryPrice, drawing.stopLossPrice));

const DRAWING_RENDERERS: DrawingRenderers = {
  line: ({ ctx, drawing, mapper, isSelected }) => renderLine(ctx, drawing, mapper, isSelected),
  rectangle: ({ ctx, drawing, mapper, isSelected }) => renderRectangle(ctx, drawing, mapper, isSelected),
  pencil: ({ ctx, drawing, mapper, isSelected }) => renderPencil(ctx, drawing, mapper, isSelected),
  highlighter: ({ ctx, drawing, mapper, isSelected }) => renderHighlighter(ctx, drawing, mapper, isSelected),
  arrow: ({ ctx, drawing, mapper, isSelected }) => renderArrow(ctx, drawing, mapper, isSelected),
  text: ({ ctx, drawing, mapper, isSelected }) => renderText(ctx, drawing, mapper, isSelected),
  priceRange: ({ ctx, drawing, mapper, isSelected }) => renderPriceRange(ctx, drawing, mapper, isSelected),
  ellipse: ({ ctx, drawing, mapper, isSelected }) => renderEllipse(ctx, drawing, mapper, isSelected),
  ruler: ({ ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel }) =>
    renderRuler(ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel),
  area: ({ ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel }) =>
    renderArea(ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel),
  fibonacci: ({ ctx, drawing, mapper, isSelected, chartHeight, chartWidth, themeColors }) =>
    renderFibonacci(ctx, drawing, mapper, isSelected, chartHeight, chartWidth, themeColors),
  ray: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderRay(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  horizontalLine: ({ ctx, drawing, mapper, isSelected, chartWidth }) => renderHorizontalLine(ctx, drawing, mapper, isSelected, chartWidth),
  verticalLine: ({ ctx, drawing, mapper, isSelected, chartHeight }) => renderVerticalLine(ctx, drawing, mapper, isSelected, chartHeight),
  channel: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderChannel(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  trendLine: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderTrendLine(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  pitchfork: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderPitchfork(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  gannFan: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderGannFan(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  longPosition: renderPositionDrawing,
  shortPosition: renderPositionDrawing,
};

export const renderDrawing = (context: DrawingToRender): void => {
  const { ctx, drawing, mapper, isSelected } = context;
  if (!drawing.visible) return;
  const render = DRAWING_RENDERERS[drawing.type] as (context: DrawingToRender) => void;
  render(context);
  if (isSelected) renderDrawingHandles(ctx, drawing, mapper);
};
