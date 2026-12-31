import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { formatChartPrice } from '@renderer/utils/formatters';
import { CHART_CONFIG } from '@shared/constants/chartConfig';
import { isValidValue, lastValidValue, type ValueSeries } from '../../seriesValues';
import { queuePriceTag } from '../../utils/priceTagBuffer';

export const strokeSeriesWithGaps = (
  ctx: CanvasRenderingContext2D,
  manager: CanvasManager,
  series: ValueSeries,
  visibleStart: number,
  visibleEnd: number,
): void => {
  ctx.beginPath();
  let isDrawing = false;
  for (let index = visibleStart; index < visibleEnd; index++) {
    const value = series[index];
    if (!isValidValue(value)) {
      isDrawing = false;
      continue;
    }
    const x = manager.indexToCenterX(index);
    const y = manager.priceToY(value);
    if (isDrawing) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    isDrawing = true;
  }
  ctx.stroke();
};

export const queueLastValueTag = (
  manager: CanvasManager,
  series: ValueSeries,
  visibleStart: number,
  visibleEnd: number,
  color: string,
): void => {
  const dimensions = manager.getDimensions();
  const value = lastValidValue(series, visibleStart, visibleEnd);
  if (value === null || !dimensions) return;
  const y = manager.priceToY(value);
  if (y < 0 || y > dimensions.chartHeight) return;
  queuePriceTag(manager, {
    priceText: formatChartPrice(value),
    y,
    fillColor: color,
    width: CHART_CONFIG.CANVAS_PADDING_RIGHT,
  });
};
