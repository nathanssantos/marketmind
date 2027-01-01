import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG, INDICATOR_LINE_WIDTHS } from '@shared/constants/chartConfig';
import { getKlineClose } from '@marketmind/types';
import { useCallback } from 'react';

const OFFSCREEN_TOLERANCE_PX = 10;
const AREA_ALPHA_HEX = '22';

export interface UseLineChartRendererProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  enabled?: boolean;
  rightMargin?: number;
}

export interface UseLineChartRendererReturn {
  render: () => void;
}

export const useLineChartRenderer = ({
  manager,
  colors,
  enabled = true,
  rightMargin,
}: UseLineChartRendererProps): UseLineChartRendererReturn => {
  const render = useCallback((): void => {
    if (!manager || !enabled) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();

    if (!ctx || !dimensions) return;

    const visibleKlines = manager.getVisibleKlines();
    if (visibleKlines.length === 0) return;

    const { chartWidth, chartHeight } = dimensions;
    const lastVisibleX = chartWidth - (rightMargin ?? CHART_CONFIG.CHART_RIGHT_MARGIN) + OFFSCREEN_TOLERANCE_PX;
    const firstIndex = Math.floor(manager.getViewport().start);

    ctx.save();

    ctx.strokeStyle = colors.lineDefault;
    ctx.lineWidth = INDICATOR_LINE_WIDTHS.LINE_CHART;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.beginPath();

    visibleKlines.forEach((kline, index) => {
      const x = manager.indexToX(firstIndex + index);
      const y = manager.priceToY(getKlineClose(kline));
      if (x < -OFFSCREEN_TOLERANCE_PX || x > lastVisibleX) return;

      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    ctx.stroke();

    ctx.fillStyle = `${colors.lineDefault}${AREA_ALPHA_HEX}`;
    ctx.lineTo(manager.indexToX(firstIndex + visibleKlines.length - 1), chartHeight);
    ctx.lineTo(manager.indexToX(firstIndex), chartHeight);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }, [manager, colors, enabled, rightMargin]);

  return { render };
};
