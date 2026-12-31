import { isValidValue } from '../../seriesValues';
import { singleSeriesOverlay } from './singleSeriesOverlay';

const POINT_RADIUS = 2;

export const renderOverlayPoints = singleSeriesOverlay({
  defaultColor: '#ff5722',
  applyStyle: (ctx, color) => {
    ctx.fillStyle = color;
  },
  draw: (ctx, manager, series, visibleStart, visibleEnd) => {
    for (let index = visibleStart; index < visibleEnd; index++) {
      const value = series[index];
      if (!isValidValue(value)) continue;
      ctx.beginPath();
      ctx.arc(manager.indexToCenterX(index), manager.priceToY(value), POINT_RADIUS, 0, Math.PI * 2);
      ctx.fill();
    }
  },
});
