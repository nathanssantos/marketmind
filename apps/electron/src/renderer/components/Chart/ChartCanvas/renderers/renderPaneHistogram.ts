import { drawHistogramBars, drawPanelValueTag, getCachedVisibleRange } from '../../utils/oscillatorRendering';
import { getOscillatorSetup, valueToYBetween } from '../../utils/oscillatorSetup';
import type { GenericRenderer } from './types';
import { paneIdOf, primarySeriesOf, textParam } from './types';

const DEFAULT_POSITIVE_COLOR = '#26a69a';
const NEGATIVE_COLOR = '#ef5350';
const BAR_SHARE_OF_KLINE = 0.8;

export const renderPaneHistogram: GenericRenderer = ({ manager }, input) => {
  const setup = getOscillatorSetup(manager, paneIdOf(input.definition));
  const series = primarySeriesOf(input);
  if (!setup || !series) return;

  const { ctx, chartWidth, visibleStart, visibleEnd, indexToX, klineWidth } = setup;
  const range = getCachedVisibleRange(manager, series, visibleStart, visibleEnd);
  if (!range.hasData) return;

  const minValue = Math.min(0, range.min);
  const maxValue = Math.max(0, range.max);
  const valueToY = valueToYBetween(setup, minValue, minValue === maxValue ? maxValue + 1 : maxValue);
  const positiveColor = textParam(input, 'color') ?? DEFAULT_POSITIVE_COLOR;
  const barWidth = Math.max(1, klineWidth * BAR_SHARE_OF_KLINE);

  drawHistogramBars({
    ctx,
    values: series,
    visibleStart,
    visibleEnd,
    indexToX,
    valueToY,
    zeroY: valueToY(0),
    positiveColor,
    negativeColor: NEGATIVE_COLOR,
    barWidth,
  });
  drawPanelValueTag({ ctx, values: series, visibleStart, visibleEnd, valueToY, chartWidth, color: positiveColor });
};
