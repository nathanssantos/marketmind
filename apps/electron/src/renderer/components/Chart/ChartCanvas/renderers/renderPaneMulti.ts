import { getEffectiveOscillatorThresholds } from '@marketmind/trading-core';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { OSCILLATOR_CONFIG } from '@shared/constants';
import type { ValueSeries } from '../../seriesValues';
import {
  drawHistogramBars,
  drawLineOnPanel,
  drawOscillatorBand,
  drawPanelValueTag,
  drawZoneLines,
  getCachedVisibleRange,
} from '../../utils/oscillatorRendering';
import { getOscillatorSetup, valueToYBetween, valueToYOfFixedRange, type OscillatorSetup } from '../../utils/oscillatorSetup';
import { PANE_SERIES_COLORS } from './paneColors';
import type { GenericRenderer, GenericRendererInput } from './types';
import { numberParam, paneIdOf, textParam } from './types';

const DEFAULT_LINE_COLOR = '#2196f3';
const DEFAULT_HIST_POSITIVE = 'rgba(38, 166, 154, 0.7)';
const DEFAULT_HIST_NEGATIVE = 'rgba(239, 83, 80, 0.7)';
const FALLBACK_PALETTE = ['#2196f3', '#ff9800', '#ffd54f', '#9c27b0', '#26a69a'];
const HISTOGRAM_BAR_SHARE_OF_KLINE = 0.7;

const HISTOGRAM_OUTPUT_KEYS = new Set(['histogram', 'hist']);

interface PaneSeries {
  values: ValueSeries;
  isHistogram: boolean;
  color: string;
}

interface ValueRange {
  min: number;
  max: number;
}

const paneSeriesOf = (input: GenericRendererInput, paneId: string): PaneSeries[] => {
  const outputColors = PANE_SERIES_COLORS[paneId]?.outputs;
  const userColor = textParam(input, 'color');
  const paneSeries: PaneSeries[] = [];
  for (const { key } of input.definition.outputs) {
    const values = input.values[key];
    if (!values) continue;
    const position = paneSeries.length;
    const firstSeriesColor = position === 0 ? userColor : undefined;
    const paletteColor = FALLBACK_PALETTE[position % FALLBACK_PALETTE.length] ?? DEFAULT_LINE_COLOR;
    paneSeries.push({
      values,
      isHistogram: HISTOGRAM_OUTPUT_KEYS.has(key),
      color: outputColors?.[key] ?? firstSeriesColor ?? paletteColor,
    });
  }
  return paneSeries;
};

const visibleRangeOf = (manager: CanvasManager, { visibleStart, visibleEnd }: OscillatorSetup, paneSeries: PaneSeries[]): ValueRange | null => {
  let min = Infinity;
  let max = -Infinity;
  for (const { values } of paneSeries) {
    const range = getCachedVisibleRange(manager, values, visibleStart, visibleEnd);
    if (range.min < min) min = range.min;
    if (range.max > max) max = range.max;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return min === max ? { min: min - 1, max: max + 1 } : { min, max };
};

export const renderPaneMulti: GenericRenderer = ({ manager }, input) => {
  const { definition, instance } = input;
  const paneId = paneIdOf(definition);
  const setup = getOscillatorSetup(manager, paneId);
  const paneSeries = paneSeriesOf(input, paneId);
  if (!setup || paneSeries.length === 0) return;

  const { valueRange } = definition;
  const range = valueRange ?? visibleRangeOf(manager, setup, paneSeries);
  if (!range) return;

  const { ctx, chartWidth, panelTop, panelHeight, visibleStart, visibleEnd, indexToX, klineWidth } = setup;
  const valueToY = valueRange ? valueToYOfFixedRange(setup, valueRange) : valueToYBetween(setup, range.min, range.max);
  const paneColors = PANE_SERIES_COLORS[paneId];

  const { oversold, overbought } = getEffectiveOscillatorThresholds(definition, instance.params);
  if (typeof oversold === 'number' && typeof overbought === 'number' && valueRange) {
    drawOscillatorBand({ ctx, chartWidth, valueToY, oversold, overbought });
  }

  const zeroY = range.min <= 0 && range.max >= 0 ? valueToY(0) : panelTop + panelHeight;
  if (paneColors?.zeroLine && range.min < 0 && range.max > 0) drawZoneLines({ ctx, chartWidth, levels: [{ y: zeroY }] });

  const positiveColor = paneColors?.histogramPositive ?? DEFAULT_HIST_POSITIVE;
  const negativeColor = paneColors?.histogramNegative ?? DEFAULT_HIST_NEGATIVE;
  const barWidth = Math.max(1, klineWidth * HISTOGRAM_BAR_SHARE_OF_KLINE);
  const lineWidth = numberParam(input, 'lineWidth') ?? OSCILLATOR_CONFIG.LINE_WIDTH;
  for (const { values, isHistogram, color } of paneSeries) {
    if (isHistogram) drawHistogramBars({ ctx, values, visibleStart, visibleEnd, indexToX, valueToY, zeroY, positiveColor, negativeColor, barWidth });
    else drawLineOnPanel({ ctx, values, visibleStart, visibleEnd, indexToX, valueToY, color, lineWidth });
  }

  const taggedSeries = paneSeries.find(({ isHistogram }) => !isHistogram) ?? paneSeries[0];
  if (taggedSeries) drawPanelValueTag({ ctx, values: taggedSeries.values, visibleStart, visibleEnd, valueToY, chartWidth, color: taggedSeries.color });
};
