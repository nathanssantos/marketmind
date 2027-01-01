import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { drawGrid } from '@renderer/utils/canvas/drawingUtils';
import { formatChartPrice } from '@renderer/utils/formatters';
import { CHART_CONFIG } from '@shared/constants';
import { useCallback, useMemo } from 'react';
import { createTimeScaleRenderer } from './renderers/TimeScaleRenderer';

const TICK_LENGTH = 5;
const TICK_LABEL_OFFSET = 8;
const AXIS_LINE_WIDTH = 2;

export interface UseGridRendererProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  enabled?: boolean;
  horizontalLines?: number;
  verticalLines?: number;
  gridLineWidth?: number;
}

export interface UseGridRendererReturn {
  render: () => void;
}

interface PriceTick {
  label: string;
  y: number;
}

const drawPriceTicks = (ctx: CanvasRenderingContext2D, ticks: PriceTick[], axisX: number, colors: ChartThemeColors): void => {
  ctx.save();
  ctx.strokeStyle = colors.axisLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const { y } of ticks) {
    ctx.moveTo(axisX, y);
    ctx.lineTo(axisX + TICK_LENGTH, y);
  }
  ctx.stroke();

  ctx.fillStyle = colors.axisLabel;
  ctx.font = CHART_CONFIG.AXIS_LABEL_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const { label, y } of ticks) ctx.fillText(label, axisX + TICK_LABEL_OFFSET, y + 1);
  ctx.restore();
};

export const useGridRenderer = ({
  manager,
  colors,
  enabled = true,
  horizontalLines = 10,
  verticalLines = 10,
  gridLineWidth,
}: UseGridRendererProps): UseGridRendererReturn => {
  const timeScaleRenderer = useMemo(
    () =>
      createTimeScaleRenderer({
        labelColor: colors.axisLabel,
        axisLineColor: colors.axisLine,
      }),
    [colors.axisLabel, colors.axisLine],
  );

  const render = useCallback((): void => {
    if (!manager) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();
    const bounds = manager.getBounds();

    if (!ctx || !dimensions || !bounds) return;

    const { width, chartHeight, height, chartWidth } = dimensions;
    const { minPrice, maxPrice } = bounds;

    const totalHeight = chartHeight + manager.getTotalPanelHeight();

    if (enabled) {
      drawGrid({
        ctx,
        width,
        height: totalHeight,
        horizontalLines,
        verticalLines,
        strokeStyle: colors.grid,
        lineWidth: gridLineWidth ?? CHART_CONFIG.GRID_LINE_WIDTH,
      });
    }

    ctx.save();
    ctx.fillStyle = colors.background;
    ctx.fillRect(chartWidth, 0, CHART_CONFIG.CANVAS_PADDING_RIGHT, totalHeight);
    ctx.fillRect(0, totalHeight, chartWidth, CHART_CONFIG.CANVAS_PADDING_BOTTOM);
    ctx.restore();

    const priceStep = (maxPrice - minPrice) / (horizontalLines + 1);
    const ticks: PriceTick[] = [];
    for (let i = 0; i <= horizontalLines + 1; i++) {
      const price = minPrice + i * priceStep;
      const y = manager.priceToY(price);
      if (y >= 0 && y <= chartHeight) ticks.push({ label: formatChartPrice(price), y });
    }
    if (ticks.length > 0) drawPriceTicks(ctx, ticks, chartWidth, colors);

    timeScaleRenderer(ctx, manager, height, chartWidth);

    ctx.save();
    ctx.strokeStyle = colors.axisLine;
    ctx.lineWidth = AXIS_LINE_WIDTH;
    ctx.beginPath();
    ctx.moveTo(chartWidth, 0);
    ctx.lineTo(chartWidth, totalHeight);
    ctx.moveTo(0, totalHeight);
    ctx.lineTo(chartWidth, totalHeight);
    ctx.stroke();
    ctx.restore();
  }, [manager, colors, enabled, horizontalLines, verticalLines, gridLineWidth, timeScaleRenderer]);

  return { render };
};
