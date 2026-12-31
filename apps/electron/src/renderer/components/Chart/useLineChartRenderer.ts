import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG, INDICATOR_LINE_WIDTHS } from '@shared/constants/chartConfig';
import { getKlineClose } from '@marketmind/types';
import { useCallback } from 'react';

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
    const viewport = manager.getViewport();

    if (!ctx || !dimensions) return;

    const visibleKlines = manager.getVisibleKlines();
    const { chartWidth, chartHeight } = dimensions;
    const effectiveWidth = chartWidth - (rightMargin ?? CHART_CONFIG.CHART_RIGHT_MARGIN);

    if (visibleKlines.length === 0) return;

    ctx.save();

    ctx.strokeStyle = colors.lineDefault;
    ctx.lineWidth = INDICATOR_LINE_WIDTHS.LINE_CHART;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.beginPath();

    visibleKlines.forEach((kline, index) => {
      const actualIndex = Math.floor(viewport.start) + index;
      const x = manager.indexToX(actualIndex);
      const y = manager.priceToY(getKlineClose(kline));

      if (x < -10 || x > effectiveWidth + 10) return;

      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });

    ctx.stroke();

    if (visibleKlines.length > 0) {
      const firstIndex = Math.floor(viewport.start);
      const lastIndex = firstIndex + visibleKlines.length - 1;
      const firstX = manager.indexToX(firstIndex);
      const lastX = manager.indexToX(lastIndex);

      ctx.fillStyle = `${colors.lineDefault}22`;
      ctx.lineTo(lastX, chartHeight);
      ctx.lineTo(firstX, chartHeight);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, [manager, colors, enabled, rightMargin, manager?.getKlines()]);

  return { render };
};
