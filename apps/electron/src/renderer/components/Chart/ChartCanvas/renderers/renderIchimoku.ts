import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { isValidValue, type ValueSeries } from '../../seriesValues';
import { queueLastValueTag, strokeSeriesWithGaps } from './overlaySeries';
import { firstVisibleIndex, saveAndClipToPriceArea, visibleEndIndex } from './priceArea';
import type { GenericRenderer } from './types';
import { numberParam, textParam } from './types';

const DEFAULT_TENKAN_COLOR = '#2962ff';
const DEFAULT_KIJUN_COLOR = '#b71c1c';
const DEFAULT_CHIKOU_COLOR = '#7c4dff';
const DEFAULT_SENKOU_A_FILL = 'rgba(38, 166, 154, 0.2)';
const DEFAULT_SENKOU_B_FILL = 'rgba(239, 83, 80, 0.2)';
const DEFAULT_LINE_WIDTH = 1;

interface Cloud {
  senkouA: ValueSeries;
  senkouB: ValueSeries;
  aboveFill: string;
  belowFill: string;
}

const fillCloudSegment = (
  ctx: CanvasRenderingContext2D,
  manager: CanvasManager,
  { senkouA, senkouB, aboveFill, belowFill }: Cloud,
  index: number,
): void => {
  const a = senkouA[index];
  const b = senkouB[index];
  const nextA = senkouA[index + 1];
  const nextB = senkouB[index + 1];
  if (!isValidValue(a) || !isValidValue(b) || !isValidValue(nextA) || !isValidValue(nextB)) return;

  const x = manager.indexToCenterX(index);
  const nextX = manager.indexToCenterX(index + 1);
  ctx.beginPath();
  ctx.moveTo(x, manager.priceToY(a));
  ctx.lineTo(nextX, manager.priceToY(nextA));
  ctx.lineTo(nextX, manager.priceToY(nextB));
  ctx.lineTo(x, manager.priceToY(b));
  ctx.closePath();
  ctx.fillStyle = a >= b ? aboveFill : belowFill;
  ctx.fill();
};

export const renderIchimoku: GenericRenderer = ({ manager, colors }, input) => {
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  if (!canvasCtx || !dimensions) return;

  const { tenkan, kijun, senkouA, senkouB, chikou } = input.values;
  if (!tenkan || !kijun || !senkouA || !senkouB || !chikou) return;

  const viewport = manager.getViewport();
  const visibleStart = firstVisibleIndex(viewport);
  const visibleEnd = visibleEndIndex(viewport, manager.getKlines().length);
  if (visibleEnd <= visibleStart) return;

  const theme = colors.ichimoku;
  const cloud: Cloud = {
    senkouA,
    senkouB,
    aboveFill: textParam(input, 'senkouAFill') ?? theme?.senkouAFill ?? DEFAULT_SENKOU_A_FILL,
    belowFill: textParam(input, 'senkouBFill') ?? theme?.senkouBFill ?? DEFAULT_SENKOU_B_FILL,
  };
  const lines = [
    { series: tenkan, color: textParam(input, 'tenkanColor') ?? theme?.tenkan ?? DEFAULT_TENKAN_COLOR },
    { series: kijun, color: textParam(input, 'kijunColor') ?? theme?.kijun ?? DEFAULT_KIJUN_COLOR },
    { series: chikou, color: textParam(input, 'chikouColor') ?? theme?.chikou ?? DEFAULT_CHIKOU_COLOR },
  ];

  saveAndClipToPriceArea(canvasCtx, dimensions);
  for (let index = visibleStart; index < visibleEnd - 1; index++) fillCloudSegment(canvasCtx, manager, cloud, index);
  canvasCtx.lineWidth = numberParam(input, 'lineWidth') ?? DEFAULT_LINE_WIDTH;
  for (const { series, color } of lines) {
    canvasCtx.strokeStyle = color;
    strokeSeriesWithGaps(canvasCtx, manager, series, visibleStart, visibleEnd);
  }
  canvasCtx.restore();

  for (const { series, color } of lines) queueLastValueTag(manager, series, visibleStart, visibleEnd, color);
};
