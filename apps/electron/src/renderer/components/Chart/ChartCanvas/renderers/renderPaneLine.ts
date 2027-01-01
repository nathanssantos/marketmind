import { getEffectiveOscillatorThresholds } from '@marketmind/trading-core';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { OSCILLATOR_CONFIG } from '@shared/constants';
import type { ValueSeries } from '../../seriesValues';
import {
  drawLineOnPanel,
  drawOscillatorBand,
  drawPanelValueTag,
  getCachedVisibleRange,
} from '../../utils/oscillatorRendering';
import { getOscillatorSetup, valueToYBetween, valueToYOfFixedRange, type OscillatorSetup } from '../../utils/oscillatorSetup';
import { PANE_LINE_COLORS } from './paneColors';
import type { GenericRenderer } from './types';
import { numberParam, paneIdOf, primarySeriesOf, textParam } from './types';

const DEFAULT_LINE_COLOR = '#2196f3';

const valueToYOfVisibleRange = (manager: CanvasManager, setup: OscillatorSetup, series: ValueSeries): ((value: number) => number) => {
  const { hasData, min, max } = getCachedVisibleRange(manager, series, setup.visibleStart, setup.visibleEnd);
  return hasData ? valueToYBetween(setup, min, max) : valueToYBetween(setup, 0, 1);
};

export const renderPaneLine: GenericRenderer = ({ manager }, input) => {
  const { definition, instance } = input;
  const paneId = paneIdOf(definition);
  const setup = getOscillatorSetup(manager, paneId);
  const series = primarySeriesOf(input);
  if (!setup || !series) return;

  const { ctx, chartWidth, visibleStart, visibleEnd, indexToX } = setup;
  const { valueRange } = definition;
  const valueToY = valueRange ? valueToYOfFixedRange(setup, valueRange) : valueToYOfVisibleRange(manager, setup, series);

  const { oversold, overbought } = getEffectiveOscillatorThresholds(definition, instance.params);
  if (typeof oversold === 'number' && typeof overbought === 'number' && valueRange) {
    drawOscillatorBand({ ctx, chartWidth, valueToY, oversold, overbought });
  }

  const color = PANE_LINE_COLORS[paneId] ?? textParam(input, 'color') ?? DEFAULT_LINE_COLOR;
  const lineWidth = numberParam(input, 'lineWidth') ?? OSCILLATOR_CONFIG.LINE_WIDTH;
  drawLineOnPanel({ ctx, values: series, visibleStart, visibleEnd, indexToX, valueToY, color, lineWidth });
  drawPanelValueTag({ ctx, values: series, visibleStart, visibleEnd, valueToY, chartWidth, color });
};
