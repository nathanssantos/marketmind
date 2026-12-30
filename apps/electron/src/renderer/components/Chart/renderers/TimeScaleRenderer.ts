import type { Kline, Viewport } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { drawLine, drawText } from '@renderer/utils/canvas/drawingUtils';
import {
  formatTimeLabel,
  getTimeLabelPriority,
  type TimeLabelPriority,
} from '@renderer/utils/formatters';
import { CHART_CONFIG } from '@shared/constants';

interface TimeMark {
  timestamp: number;
  x: number;
}

interface TimeLabel {
  x: number;
  text: string;
}

interface OccupiedRange {
  left: number;
  right: number;
}

const PRIORITIES_BY_WEIGHT: TimeLabelPriority[] = ['year', 'month', 'day', 'hour', 'minute'];

export interface TimeScaleRendererOptions {
  labelColor: string;
  axisLineColor: string;
  font?: string;
  minLabelGap?: number;
}

const getIntervalMs = (klines: Kline[]): number => {
  if (klines.length < 2) return 4 * 60 * 60 * 1000;

  const first = klines[0]!;
  const last = klines[klines.length - 1]!;

  const firstTime = typeof first.openTime === 'number' ? first.openTime : new Date(first.openTime).getTime();
  const lastTime = typeof last.openTime === 'number' ? last.openTime : new Date(last.openTime).getTime();

  return (lastTime - firstTime) / (klines.length - 1);
};

const priorityByKline = new WeakMap<Kline, TimeLabelPriority>();

const priorityOf = (kline: Kline, previous: Kline): TimeLabelPriority => {
  const known = priorityByKline.get(kline);
  if (known) return known;
  const priority = getTimeLabelPriority(kline.openTime, previous.openTime);
  priorityByKline.set(kline, priority);
  return priority;
};

const marksByPriority = (klines: Kline[], viewport: Viewport, manager: CanvasManager): Record<TimeLabelPriority, TimeMark[]> => {
  const marks: Record<TimeLabelPriority, TimeMark[]> = { year: [], month: [], day: [], hour: [], minute: [] };
  const firstVisible = Math.max(0, Math.floor(viewport.start));
  const visibleEnd = Math.ceil(viewport.end);
  const lastIndex = klines.length - 1;
  const lastOpenTime = klines[lastIndex]!.openTime;
  const intervalMs = getIntervalMs(klines);
  let previousTimestamp: number | null = null;

  for (let index = firstVisible; index < visibleEnd; index += 1) {
    const kline = klines[index];
    const timestamp = kline ? kline.openTime : lastOpenTime + (index - lastIndex) * intervalMs;
    const priority = kline && index > firstVisible
      ? priorityOf(kline, klines[index - 1]!)
      : getTimeLabelPriority(timestamp, previousTimestamp);
    marks[priority].push({ timestamp, x: manager.indexToCenterX(index) });
    previousTimestamp = timestamp;
  }

  return marks;
};

const firstRangeEndingAfter = (ranges: OccupiedRange[], x: number): number => {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle]!.right < x) low = middle + 1;
    else high = middle;
  }
  return low;
};

const isFree = (ranges: OccupiedRange[], left: number, right: number, gap: number): boolean => {
  const next = ranges[firstRangeEndingAfter(ranges, left - gap)];
  return !next || right + gap < next.left;
};

const labelsThatFit = (
  marks: Record<TimeLabelPriority, TimeMark[]>,
  minGap: number,
  chartWidth: number,
  widthOf: (text: string) => number,
): TimeLabel[] => {
  const labels: TimeLabel[] = [];
  const occupied: OccupiedRange[] = [];

  for (const priority of PRIORITIES_BY_WEIGHT) {
    for (const { timestamp, x } of marks[priority]) {
      if (!isFree(occupied, x, x, minGap)) continue;
      const text = formatTimeLabel(timestamp, priority);
      const halfWidth = widthOf(text) / 2;
      const left = x - halfWidth;
      const right = x + halfWidth;
      if (left < 0 || right > chartWidth || !isFree(occupied, left, right, minGap)) continue;
      occupied.splice(firstRangeEndingAfter(occupied, left), 0, { left, right });
      labels.push({ x, text });
    }
  }

  return labels;
};

export const createTimeScaleRenderer = (options: TimeScaleRendererOptions) => {
  const {
    labelColor,
    axisLineColor,
    font = CHART_CONFIG.AXIS_LABEL_FONT,
    minLabelGap = CHART_CONFIG.TIME_LABEL_MIN_GAP,
  } = options;

  const widthByText = new Map<string, number>();

  return (
    ctx: CanvasRenderingContext2D,
    manager: CanvasManager,
    height: number,
    chartWidth: number,
  ): void => {
    const klines = manager.getKlines();
    const viewport = manager.getViewport();

    if (klines.length === 0) return;

    ctx.font = font;

    const widthOf = (text: string): number => {
      const known = widthByText.get(text);
      if (known !== undefined) return known;
      const { width } = ctx.measureText(text);
      widthByText.set(text, width);
      return width;
    };
    const visibleLabels = labelsThatFit(marksByPriority(klines, viewport, manager), minLabelGap, chartWidth, widthOf);

    const timeAxisY = height - CHART_CONFIG.CANVAS_PADDING_BOTTOM;

    visibleLabels.forEach((label) => {
      drawText(
        ctx,
        label.text,
        label.x,
        timeAxisY + 10,
        labelColor,
        font,
        'center',
        'top',
      );

      drawLine(ctx, label.x, timeAxisY, label.x, timeAxisY + 5, axisLineColor, 1);
    });
  };
};
