import type { EstimatedLiquidationLevel, Kline, LiquidityHeatmapLiquidation } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { dashPattern } from '../../dashPattern';
import { firstVisibleIndex, saveAndClipToPriceArea, visibleEndIndex } from './priceArea';
import type { GenericRenderer } from './types';

const MARKER_RADIUS = 3.5;
const ESTIMATED_LINE_DASH = dashPattern({ dash: 6, gap: 4 });
const SELL_MARKER_FILL = 'rgba(255, 60, 60, 0.9)';
const BUY_MARKER_FILL = 'rgba(60, 255, 120, 0.9)';
const LONG_LIQ_LINE = 'rgba(255, 80, 80, 0.4)';
const SHORT_LIQ_LINE = 'rgba(80, 255, 140, 0.4)';

const visibleIndexAt = (klines: Kline[], time: number, visibleStart: number, visibleEnd: number): number | null => {
  for (let index = visibleStart; index < visibleEnd; index++) {
    const kline = klines[index];
    if (kline && kline.openTime <= time && time < kline.closeTime) return index;
  }
  const lastVisible = klines[visibleEnd - 1];
  return lastVisible && time >= lastVisible.openTime ? visibleEnd - 1 : null;
};

const isInPriceArea = (manager: CanvasManager, y: number): boolean =>
  y >= 0 && y <= (manager.getDimensions()?.chartHeight ?? 0);

const drawLiquidations = (
  ctx: CanvasRenderingContext2D,
  manager: CanvasManager,
  liquidations: LiquidityHeatmapLiquidation[],
  columnWidth: number,
): void => {
  const klines = manager.getKlines();
  const viewport = manager.getViewport();
  const visibleStart = firstVisibleIndex(viewport);
  const visibleEnd = visibleEndIndex(viewport, klines.length);

  for (const { price, time, side } of liquidations) {
    const y = manager.priceToY(price);
    if (!isInPriceArea(manager, y)) continue;
    const index = visibleIndexAt(klines, time, visibleStart, visibleEnd);
    if (index === null) continue;
    const x = manager.indexToX(index) + columnWidth / 2;
    if (x < 0 && index !== visibleEnd - 1) continue;

    ctx.fillStyle = side === 'SELL' ? SELL_MARKER_FILL : BUY_MARKER_FILL;
    ctx.beginPath();
    ctx.arc(x, y, MARKER_RADIUS, 0, Math.PI * 2);
    ctx.fill();
  }
};

const drawEstimatedLevels = (
  ctx: CanvasRenderingContext2D,
  manager: CanvasManager,
  levels: EstimatedLiquidationLevel[],
  chartWidth: number,
): void => {
  ctx.setLineDash(ESTIMATED_LINE_DASH);
  ctx.lineWidth = 1;
  for (const { price, side } of levels) {
    const y = manager.priceToY(price);
    if (!isInPriceArea(manager, y)) continue;
    ctx.strokeStyle = side === 'LONG' ? LONG_LIQ_LINE : SHORT_LIQ_LINE;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(chartWidth, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
};

export const renderLiquidationMarkers: GenericRenderer = ({ manager, external }) => {
  const data = external?.liquidityHeatmapRef?.current;
  if (!data || (data.liquidations.length === 0 && data.estimatedLevels.length === 0)) return;

  const canvasCtx = manager.getContext();
  const dimensions = manager.getDimensions();
  const viewport = manager.getViewport();
  if (!canvasCtx || !dimensions) return;
  const hasVisibleKlines = firstVisibleIndex(viewport) < visibleEndIndex(viewport, manager.getKlines().length);
  if (!hasVisibleKlines || viewport.end <= viewport.start) return;

  const { chartWidth } = dimensions;
  const columnWidth = Math.max(1, chartWidth / (viewport.end - viewport.start));

  saveAndClipToPriceArea(canvasCtx, dimensions);
  if (data.liquidations.length > 0) drawLiquidations(canvasCtx, manager, data.liquidations, columnWidth);
  if (data.estimatedLevels.length > 0) drawEstimatedLevels(canvasCtx, manager, data.estimatedLevels, chartWidth);
  canvasCtx.restore();
};
