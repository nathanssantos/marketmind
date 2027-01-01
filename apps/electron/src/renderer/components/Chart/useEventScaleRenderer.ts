import type { MarketEvent } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useCallback } from 'react';
import { drawEventScale } from './renderers/EventScaleRenderer';

interface UseEventScaleRendererProps {
  manager: CanvasManager | null;
  events: MarketEvent[];
  colors: ChartThemeColors;
  enabled?: boolean;
}

export const useEventScaleRenderer = ({
  manager,
  events,
  colors: { background: backgroundColor, axisLine: borderColor },
  enabled = true,
}: UseEventScaleRendererProps): { render: () => void } => {
  const render = useCallback((): void => {
    if (!manager || !enabled || events.length === 0) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();
    if (!ctx || !dimensions || manager.getEventRowHeight() === 0) return;

    drawEventScale(ctx, manager, {
      events,
      rowY: manager.getEventRowY(),
      chartWidth: dimensions.chartWidth,
      backgroundColor,
      borderColor,
    });
  }, [manager, events, enabled, backgroundColor, borderColor]);

  return { render };
};
