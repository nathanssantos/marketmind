import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG, PANEL_COLORS, OSCILLATOR_CONFIG, LINE_WIDTHS } from '@shared/constants';
import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { lastValidValue, type ValueSeries } from '../seriesValues';

interface OscillatorPanelConfig {
  ctx: CanvasRenderingContext2D;
  panelY: number;
  panelHeight: number;
  chartWidth: number;
}

interface ZoneLevelConfig {
  y: number;
}

export const drawPanelBackground = ({
  ctx,
  panelY,
  panelHeight,
  chartWidth,
}: OscillatorPanelConfig): void => {
  ctx.fillStyle = PANEL_COLORS.BACKGROUND;
  ctx.fillRect(0, panelY, chartWidth, panelHeight);
};

const drawZoneFill = ({
  ctx,
  chartWidth,
  topY,
  bottomY,
}: Pick<OscillatorPanelConfig, 'ctx' | 'chartWidth'> & { topY: number; bottomY: number }): void => {
  ctx.fillStyle = PANEL_COLORS.ZONE_FILL;
  const y = Math.min(topY, bottomY);
  const height = Math.abs(bottomY - topY);
  ctx.fillRect(0, y, chartWidth, height);
};

export const drawZoneLines = ({
  ctx,
  chartWidth,
  levels,
}: Pick<OscillatorPanelConfig, 'ctx' | 'chartWidth'> & { levels: ZoneLevelConfig[] }): void => {
  ctx.strokeStyle = PANEL_COLORS.ZONE_LINE;
  ctx.lineWidth = LINE_WIDTHS.THIN;
  ctx.setLineDash(OSCILLATOR_CONFIG.ZONE_LINE_DASH as number[]);

  for (const level of levels) {
    ctx.beginPath();
    ctx.moveTo(0, level.y);
    ctx.lineTo(chartWidth, level.y);
    ctx.stroke();
  }

  ctx.setLineDash([]);
};

export const drawOscillatorBand = ({
  ctx,
  chartWidth,
  valueToY,
  oversold,
  overbought,
}: Pick<OscillatorPanelConfig, 'ctx' | 'chartWidth'> & { valueToY: (value: number) => number; oversold: number; overbought: number }): void => {
  const topY = valueToY(overbought);
  const bottomY = valueToY(oversold);
  const centerY = valueToY((oversold + overbought) / 2);
  drawZoneFill({ ctx, chartWidth, topY, bottomY });
  drawZoneLines({ ctx, chartWidth, levels: [{ y: topY }, { y: centerY }, { y: bottomY }] });
};

export const drawLineOnPanel = (
  ctx: CanvasRenderingContext2D,
  values: ValueSeries,
  visibleStart: number,
  visibleEnd: number,
  indexToX: (i: number) => number,
  valueToY: (v: number) => number,
  color: string,
  lineWidth: number = OSCILLATOR_CONFIG.LINE_WIDTH,
): void => {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();

  let isFirstPoint = true;
  for (let i = visibleStart; i < visibleEnd; i++) {
    const value = values[i];
    if (value === null || value === undefined) continue;

    const x = indexToX(i);
    const y = valueToY(value);

    if (isFirstPoint) {
      ctx.moveTo(x, y);
      isFirstPoint = false;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
};

export const drawHistogramBars = (
  ctx: CanvasRenderingContext2D,
  values: ValueSeries,
  visibleStart: number,
  visibleEnd: number,
  indexToX: (i: number) => number,
  valueToY: (v: number) => number,
  zeroY: number,
  positiveColor: string,
  negativeColor: string,
  barWidth: number,
): void => {
  ctx.fillStyle = positiveColor;
  for (let i = visibleStart; i < visibleEnd; i++) {
    const value = values[i];
    if (value === null || value === undefined || value < 0) continue;
    const x = indexToX(i) - barWidth / 2;
    const y = valueToY(value);
    ctx.fillRect(x, Math.min(y, zeroY), barWidth, Math.abs(zeroY - y));
  }

  ctx.fillStyle = negativeColor;
  for (let i = visibleStart; i < visibleEnd; i++) {
    const value = values[i];
    if (value === null || value === undefined || value >= 0) continue;
    const x = indexToX(i) - barWidth / 2;
    const y = valueToY(value);
    ctx.fillRect(x, Math.min(y, zeroY), barWidth, Math.abs(zeroY - y));
  }
};

export interface VisibleRange {
  min: number;
  max: number;
  hasData: boolean;
}

const calculateVisibleRange = (
  data: ValueSeries,
  startIndex: number,
  endIndex: number,
): VisibleRange => {
  let min = Infinity;
  let max = -Infinity;
  let hasData = false;

  for (let i = startIndex; i < endIndex; i++) {
    const value = data[i];
    if (value === null || value === undefined) continue;
    hasData = true;
    if (value < min) min = value;
    if (value > max) max = value;
  }

  return { min, max, hasData };
};

const seriesIdMap = new WeakMap<ValueSeries, number>();
let nextSeriesId = 1;

const getSeriesId = (series: ValueSeries): number => {
  let id = seriesIdMap.get(series);
  if (id === undefined) {
    id = nextSeriesId++;
    seriesIdMap.set(series, id);
  }
  return id;
};

export const getCachedVisibleRange = (
  manager: CanvasManager,
  series: ValueSeries,
  startIndex: number,
  endIndex: number,
): VisibleRange => {
  const id = getSeriesId(series);
  const key = `vr:${id}:${startIndex}:${endIndex}`;
  return manager.getFrameCached<VisibleRange>(key, () => calculateVisibleRange(series, startIndex, endIndex));
};

export const createNormalizedValueToY = (
  panelTop: number,
  panelHeight: number,
  padding: number,
  flipped = false,
): ((value: number) => number) => {
  const innerHeight = panelHeight - padding * 2;
  return (value: number) => {
    const ratio = value / 100;
    return flipped
      ? panelTop + padding + ratio * innerHeight
      : panelTop + padding + innerHeight - ratio * innerHeight;
  };
};

export const createDynamicValueToY = (
  panelTop: number,
  panelHeight: number,
  padding: number,
  minValue: number,
  maxValue: number,
  flipped = false,
): ((value: number) => number) => {
  const innerHeight = panelHeight - padding * 2;
  const range = maxValue - minValue || 1;
  return (value: number) => {
    const normalized = (value - minValue) / range;
    return flipped
      ? panelTop + padding + innerHeight * normalized
      : panelTop + padding + innerHeight * (1 - normalized);
  };
};

const PANEL_TAG_WIDTH = CHART_CONFIG.CANVAS_PADDING_RIGHT;

const BILLION = 1_000_000_000;
const MILLION = 1_000_000;
const THOUSAND = 1_000;
const SMALLEST_IN_THOUSANDS = 10_000;
const DECIMALS_BELOW_ONE = 4;

const formatPanelValue = (value: number): string => {
  const size = Math.abs(value);
  if (size >= BILLION) return `${(value / BILLION).toFixed(1)}B`;
  if (size >= MILLION) return `${(value / MILLION).toFixed(1)}M`;
  if (size >= SMALLEST_IN_THOUSANDS) return `${(value / THOUSAND).toFixed(1)}K`;
  if (size >= 100) return value.toFixed(1);
  if (size >= 1) return value.toFixed(2);
  return value.toFixed(DECIMALS_BELOW_ONE);
};

export const drawPanelValueTag = (
  ctx: CanvasRenderingContext2D,
  values: ValueSeries,
  visibleStart: number,
  visibleEnd: number,
  valueToY: (v: number) => number,
  chartWidth: number,
  color: string,
): void => {
  const lastValue = lastValidValue(values, visibleStart, visibleEnd);
  if (lastValue === null) return;

  const y = valueToY(lastValue);
  drawPriceTag(ctx, formatPanelValue(lastValue), y, chartWidth, color, PANEL_TAG_WIDTH);
};
