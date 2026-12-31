import { INDICATOR_COLORS } from '@shared/constants';
import { firstVisibleIndex, saveAndClipToPriceArea } from './priceArea';
import type { GenericRenderer } from './types';
import { numberParam } from './types';
import { buildVolumeProfile, type VolumeLevel } from './volumeProfile';

const DEFAULT_OPACITY_PERCENT = 30;
const POINT_OF_CONTROL_OPACITY = 0.6;
const DEFAULT_BUCKET_COUNT = 100;
const DEFAULT_MAX_BAR_WIDTH = 120;
const BAR_SHARE_OF_BUCKET = 0.9;
const POINT_OF_CONTROL_DASH = [4, 2];

const bucketPriceSizeOf = (levels: VolumeLevel[]): number => {
  const lowest = levels[0];
  const highest = levels.at(-1);
  return lowest && highest && levels.length > 1 ? (highest.price - lowest.price) / levels.length : 1;
};

const strokeAcross = (ctx: CanvasRenderingContext2D, y: number, chartWidth: number, color: string): void => {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(POINT_OF_CONTROL_DASH);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(chartWidth, y);
  ctx.stroke();
  ctx.setLineDash([]);
};

export const renderVolumeProfile: GenericRenderer = ({ manager, colors }, input) => {
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  if (!canvasCtx || !dimensions) return;

  const klines = manager.getKlines();
  const viewport = manager.getViewport();
  const visibleEnd = Math.min(klines.length, Math.ceil(viewport.end) + 1);
  const profile = buildVolumeProfile(klines, firstVisibleIndex(viewport), visibleEnd, numberParam(input, 'numBuckets') ?? DEFAULT_BUCKET_COUNT);
  if (!profile) return;

  const { levels, pointOfControl, maxVolume } = profile;
  const { chartWidth, chartHeight } = dimensions;
  const maxBarWidth = numberParam(input, 'maxBarWidth') ?? DEFAULT_MAX_BAR_WIDTH;
  const opacity = (numberParam(input, 'opacity') ?? DEFAULT_OPACITY_PERCENT) / 100;
  const bucketHeight = Math.abs(manager.priceToY(0) - manager.priceToY(bucketPriceSizeOf(levels)));
  const barHeight = Math.max(1, bucketHeight * BAR_SHARE_OF_BUCKET);

  saveAndClipToPriceArea(canvasCtx, dimensions);
  for (const { price, volume, buyVolume } of levels) {
    const y = manager.priceToY(price);
    if (y < -barHeight || y > chartHeight + barHeight) continue;

    const barWidth = (volume / maxVolume) * maxBarWidth;
    const buyWidth = barWidth * (buyVolume / volume);
    const x = chartWidth - barWidth;
    const isPointOfControl = price === pointOfControl;

    canvasCtx.globalAlpha = isPointOfControl ? POINT_OF_CONTROL_OPACITY : opacity;
    canvasCtx.fillStyle = colors.bullish;
    canvasCtx.fillRect(x, y - barHeight / 2, buyWidth, barHeight);
    canvasCtx.fillStyle = colors.bearish;
    canvasCtx.fillRect(x + buyWidth, y - barHeight / 2, barWidth - buyWidth, barHeight);

    if (isPointOfControl) strokeAcross(canvasCtx, y, chartWidth, colors.orderFlow?.pocLine ?? INDICATOR_COLORS.POC_LINE);
  }
  canvasCtx.globalAlpha = 1;
  canvasCtx.restore();
};
