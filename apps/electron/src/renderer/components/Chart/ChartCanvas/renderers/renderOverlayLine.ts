import { strokeSeriesWithGaps } from './overlaySeries';
import { singleSeriesOverlay } from './singleSeriesOverlay';
import { numberParam } from './types';

const DEFAULT_LINE_WIDTH = 1;

export const renderOverlayLine = singleSeriesOverlay({
  defaultColor: '#2196f3',
  applyStyle: (ctx, color, input) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = numberParam(input, 'lineWidth') ?? DEFAULT_LINE_WIDTH;
  },
  draw: strokeSeriesWithGaps,
});
