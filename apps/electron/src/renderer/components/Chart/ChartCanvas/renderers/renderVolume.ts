import { getKlineClose, getKlineOpen, getKlineVolume, type Kline } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { hexToRgba } from '@renderer/utils/canvas/cssColor';
import { drawRect } from '@renderer/utils/canvas/drawingUtils';
import { calculateVolumeMA, getVolumeMAPeriod, type VolumeMovingAverage } from '@renderer/utils/indicators/volume';
import { CHART_CONFIG, INDICATOR_LINE_WIDTHS } from '@shared/constants';
import { saveAndClipToPriceArea } from './priceArea';
import type { GenericRenderer, GenericRendererCtx } from './types';

const VOLUME_OPACITY = 0.3;
const HOVERED_OPACITY_FACTOR = 2.5;
const PROJECTION_OPACITY_FACTOR = 0.8;
const HOVERED_VOLUME_OPACITY = VOLUME_OPACITY * HOVERED_OPACITY_FACTOR;
const PROJECTION_OPACITY = VOLUME_OPACITY * PROJECTION_OPACITY_FACTOR;
const VOLUME_AVERAGE_OPACITY = 0.5;
const HOVER_SHADOW_BLUR = 6;
const PROJECTION_DASH = [4, 2];
const PROJECTION_LINE_WIDTH = 2;
const PROJECTION_INSET = 1;
const DEFAULT_TIMEFRAME = '1h';
const OPAQUE_HEX_COLOR = /^#[0-9a-f]{6}$/i;

const volumeMAByKlines = new WeakMap<Kline[], VolumeMovingAverage>();

const getCachedVolumeMA = (klines: Kline[], period: number): VolumeMovingAverage => {
  const known = volumeMAByKlines.get(klines);
  if (known?.period === period && known.values.length === klines.length) return known;
  const result = calculateVolumeMA(klines, period);
  volumeMAByKlines.set(klines, result);
  return result;
};

const translucent = (color: string, alpha: number): string =>
  OPAQUE_HEX_COLOR.test(color) ? hexToRgba(color, alpha) : `rgba(120, 120, 120, ${alpha})`;

interface VolumeScale {
  baseY: number;
  maxHeight: number;
  maxVolume: number;
}

const heightOf = (volume: number, { maxHeight, maxVolume }: VolumeScale): number => (volume / maxVolume) * maxHeight;

const projectedHeightOf = (kline: Kline, scale: VolumeScale): number => {
  const duration = kline.closeTime - kline.openTime;
  const elapsed = Date.now() - kline.openTime;
  if (duration <= 0 || elapsed <= 0 || elapsed >= duration) return 0;
  return Math.min(heightOf(getKlineVolume(kline) / (elapsed / duration), scale), scale.maxHeight);
};

interface VolumeProjection {
  ctx: CanvasRenderingContext2D;
  barLeft: number;
  barWidth: number;
  barTopY: number;
  projectedTopY: number;
  color: string;
}

const drawProjection = ({ ctx, barLeft, barWidth, barTopY, projectedTopY, color }: VolumeProjection): void => {
  const leftX = barLeft + PROJECTION_INSET;
  const rightX = barLeft + barWidth - PROJECTION_INSET;

  ctx.save();
  ctx.setLineDash(PROJECTION_DASH);
  ctx.strokeStyle = translucent(color, PROJECTION_OPACITY);
  ctx.lineWidth = PROJECTION_LINE_WIDTH;
  ctx.beginPath();
  ctx.moveTo(leftX, projectedTopY);
  ctx.lineTo(rightX, projectedTopY);
  ctx.moveTo(rightX, projectedTopY);
  ctx.lineTo(rightX, barTopY);
  ctx.moveTo(leftX, projectedTopY);
  ctx.lineTo(leftX, barTopY);
  ctx.stroke();
  ctx.restore();
};

const drawVolumeBars = (
  ctx: CanvasRenderingContext2D,
  { manager, colors, external }: GenericRendererCtx,
  scale: VolumeScale,
  chartWidth: number,
): void => {
  const { start, end, klineWidth } = manager.getViewport();
  const sideGap = (chartWidth / (end - start) - klineWidth) / 2;
  const firstIndex = Math.floor(start);
  const lastKlineIndex = manager.getKlines().length - 1;
  const hoveredKlineIndex = external?.hoveredKlineIndexRef?.current;
  const bullishFill = translucent(colors.bullish, VOLUME_OPACITY);
  const bearishFill = translucent(colors.bearish, VOLUME_OPACITY);

  manager.getVisibleKlines().forEach((kline, position) => {
    const index = firstIndex + position;
    const x = manager.indexToX(index);
    if (x + klineWidth < 0 || x > chartWidth) return;

    const isBullish = getKlineClose(kline) >= getKlineOpen(kline);
    const color = isBullish ? colors.bullish : colors.bearish;
    const height = heightOf(getKlineVolume(kline), scale);
    const left = x + sideGap;
    const topY = scale.baseY - height;

    if (hoveredKlineIndex === index) {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = HOVER_SHADOW_BLUR;
      drawRect({ ctx, x: left, y: topY, width: klineWidth, height, fillStyle: translucent(color, HOVERED_VOLUME_OPACITY) });
      ctx.restore();
    } else {
      drawRect({ ctx, x: left, y: topY, width: klineWidth, height, fillStyle: isBullish ? bullishFill : bearishFill });
    }

    if (index !== lastKlineIndex) return;
    const projectedHeight = projectedHeightOf(kline, scale);
    if (projectedHeight > height) {drawProjection({
      ctx,
      barLeft: left,
      barWidth: klineWidth,
      barTopY: topY,
      projectedTopY: scale.baseY - projectedHeight,
      color,
    });}
  });
};

const strokeVolumeAverage = (
  ctx: CanvasRenderingContext2D,
  manager: CanvasManager,
  averages: (number | null)[],
  scale: VolumeScale,
  chartWidth: number,
): void => {
  const { start, end, klineWidth } = manager.getViewport();
  const halfColumn = chartWidth / (end - start) / 2;
  const visibleEnd = Math.min(Math.ceil(end), averages.length);
  let isDrawing = false;

  ctx.beginPath();
  for (let index = Math.floor(start); index < visibleEnd; index++) {
    const average = averages[index];
    const x = manager.indexToX(index);
    if (average === null || average === undefined || x + klineWidth < 0 || x > chartWidth) continue;

    const y = scale.baseY - heightOf(average, scale);
    if (isDrawing) ctx.lineTo(x + halfColumn, y);
    else ctx.moveTo(x + halfColumn, y);
    isDrawing = true;
  }
  ctx.stroke();
};

export const renderVolume: GenericRenderer = (rendererCtx) => {
  const { manager, colors, external } = rendererCtx;
  const canvasCtx = manager.getContext();
  const dimensions = manager.getDimensions();
  const bounds = manager.getBounds();
  if (!canvasCtx || !dimensions || !bounds) return;

  const klines = manager.getKlines();
  const { chartHeight, chartWidth } = dimensions;
  const scale: VolumeScale = {
    baseY: chartHeight,
    maxHeight: chartHeight * (external?.volumeHeightRatio ?? CHART_CONFIG.VOLUME_HEIGHT_RATIO),
    maxVolume: bounds.maxVolume,
  };

  saveAndClipToPriceArea(canvasCtx, dimensions);
  drawVolumeBars(canvasCtx, rendererCtx, scale, chartWidth);

  if (klines.length > 0) {
    const { values } = getCachedVolumeMA(klines, getVolumeMAPeriod(external?.timeframe ?? DEFAULT_TIMEFRAME));
    canvasCtx.strokeStyle = colors.volume;
    canvasCtx.globalAlpha = VOLUME_AVERAGE_OPACITY;
    canvasCtx.lineWidth = INDICATOR_LINE_WIDTHS.VOLUME_MA;
    strokeVolumeAverage(canvasCtx, manager, values, scale, chartWidth);
    canvasCtx.globalAlpha = 1;
  }

  canvasCtx.restore();
};
