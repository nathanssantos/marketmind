import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { formatChartPrice } from '@renderer/utils/formatters';
import { CHART_CONFIG } from '@shared/constants';
import type { RefObject } from 'react';
import { useCallback } from 'react';
import { LINE_STYLE_DASHES, type LineStyle } from './lineStyleDashes';

const CROSSHAIR_ALPHA = 0.6;
const CROSSHAIR_DASHES: Record<LineStyle, number[]> = { ...LINE_STYLE_DASHES, solid: [1, 3] };

interface UseCrosshairPriceLineRendererProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  enabled?: boolean;
  mousePositionRef: RefObject<{ x: number; y: number } | null>;
  lineWidth?: number;
  lineStyle?: LineStyle;
  rightMargin?: number;
}

interface UseCrosshairPriceLineRendererReturn {
  render: () => void;
}

export const useCrosshairPriceLineRenderer = ({
  manager,
  colors,
  enabled = true,
  mousePositionRef,
  lineWidth = 1,
  lineStyle = 'solid',
  rightMargin = CHART_CONFIG.CHART_RIGHT_MARGIN,
}: UseCrosshairPriceLineRendererProps): UseCrosshairPriceLineRendererReturn => {
  const render = useCallback((): void => {
    const mousePosition = mousePositionRef.current;
    if (!enabled || !manager || !mousePosition) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();
    if (!ctx || !dimensions || !manager.getBounds()) return;

    const { x: mouseX, y: mouseY } = mousePosition;
    const { width, height, chartWidth, chartHeight } = dimensions;
    if (mouseX >= width - rightMargin || mouseY < 0 || mouseY > chartHeight) return;

    ctx.save();
    ctx.strokeStyle = colors.crosshair;
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = CROSSHAIR_ALPHA;
    ctx.setLineDash(CROSSHAIR_DASHES[lineStyle]);

    ctx.beginPath();
    ctx.moveTo(mouseX, 0);
    ctx.lineTo(mouseX, height - CHART_CONFIG.CANVAS_PADDING_BOTTOM);
    ctx.stroke();

    ctx.beginPath();
    ctx.rect(0, 0, chartWidth, chartHeight);
    ctx.clip();

    ctx.beginPath();
    ctx.moveTo(0, mouseY);
    ctx.lineTo(chartWidth, mouseY);
    ctx.stroke();
    ctx.restore();

    const priceText = formatChartPrice(manager.yToPrice(mouseY));
    drawPriceTag({
      ctx,
      priceText,
      y: mouseY,
      x: chartWidth,
      fillColor: colors.crosshair,
      fixedWidth: CHART_CONFIG.CANVAS_PADDING_RIGHT,
      textColor: colors.background,
    });
  }, [enabled, manager, colors, lineWidth, lineStyle, rightMargin, mousePositionRef]);

  return { render };
};
