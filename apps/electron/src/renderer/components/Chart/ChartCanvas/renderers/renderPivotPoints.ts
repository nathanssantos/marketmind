import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG } from '@shared/constants';
import { isValidValue, type ValueSeries } from '../../seriesValues';
import { firstVisibleIndex, saveAndClipToPriceArea, visibleEndIndex } from './priceArea';
import type { GenericRenderer } from './types';
import { textParam } from './types';

const DEFAULT_HIGH_COLOR = '#ef4444';
const DEFAULT_LOW_COLOR = '#22c55e';
const DOT_RADIUS = 4;
const DOT_OFFSET_X = 3;
const LEVEL_LINE_DASH = [4, 4];

const drawPivotMarker = (ctx: CanvasRenderingContext2D, x: number, y: number, lineEndX: number, color: string): void => {
  ctx.beginPath();
  ctx.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(LEVEL_LINE_DASH);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(lineEndX, y);
  ctx.stroke();
  ctx.setLineDash([]);
};

const drawPivots = (ctx: CanvasRenderingContext2D, manager: CanvasManager, pivots: ValueSeries | undefined, color: string): void => {
  const dimensions = manager.getDimensions();
  if (!pivots || !dimensions) return;
  const viewport = manager.getViewport();
  const visibleEnd = visibleEndIndex(viewport, manager.getKlines().length);
  const lineEndX = dimensions.chartWidth - CHART_CONFIG.CHART_RIGHT_MARGIN;

  for (let index = firstVisibleIndex(viewport); index < visibleEnd; index++) {
    const value = pivots[index];
    if (!isValidValue(value)) continue;
    const y = manager.priceToY(value);
    if (y >= 0 && y <= dimensions.chartHeight) drawPivotMarker(ctx, manager.indexToX(index) + DOT_OFFSET_X, y, lineEndX, color);
  }
};

export const renderPivotPoints: GenericRenderer = ({ manager, colors }, input) => {
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  const { pivotHigh, pivotLow } = input.values;
  if (!canvasCtx || !dimensions || (!pivotHigh && !pivotLow)) return;

  const highColor = textParam(input, 'highColor') ?? colors.pivotPoints?.resistance ?? DEFAULT_HIGH_COLOR;
  const lowColor = textParam(input, 'lowColor') ?? colors.pivotPoints?.support ?? DEFAULT_LOW_COLOR;

  saveAndClipToPriceArea(canvasCtx, dimensions);
  drawPivots(canvasCtx, manager, pivotHigh, highColor);
  drawPivots(canvasCtx, manager, pivotLow, lowColor);
  canvasCtx.restore();
};
