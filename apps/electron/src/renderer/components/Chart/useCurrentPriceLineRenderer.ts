import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { formatCountdown, secondsUntil } from '@renderer/utils/canvas/candleCountdown';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { drawCurrentPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { formatChartPrice } from '@renderer/utils/formatters';
import { CHART_CONFIG, INDICATOR_LINE_WIDTHS } from '@shared/constants';
import { useCallback } from 'react';
import { LINE_STYLE_DASHES, type LineStyle } from './lineStyleDashes';
import { isKlineBullishInclusive } from './utils/klineColor';

interface UseCurrentPriceLineRendererProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  enabled?: boolean;
  lineWidth?: number;
  lineStyle?: LineStyle;
  timeframe?: string;
}

interface UseCurrentPriceLineRendererReturn {
  render: () => void;
  renderLine: () => void;
  renderLabel: () => void;
}

interface CurrentPriceOnChart {
  ctx: CanvasRenderingContext2D;
  chartWidth: number;
  lastKline: Kline;
  price: number;
  y: number;
}

const locateCurrentPrice = (manager: CanvasManager): CurrentPriceOnChart | null => {
  const ctx = manager.getContext();
  const dimensions = manager.getDimensions();
  const lastKline = manager.getKlines().at(-1);
  if (!lastKline || !ctx || !dimensions || !manager.getBounds()) return null;

  const price = getKlineClose(lastKline);
  const y = manager.priceToY(price);
  if (y < 0 || y > dimensions.chartHeight) return null;
  return { ctx, chartWidth: dimensions.chartWidth, lastKline, price, y };
};

export const useCurrentPriceLineRenderer = ({
  manager,
  colors,
  enabled = true,
  lineWidth = INDICATOR_LINE_WIDTHS.CURRENT_PRICE,
  lineStyle = CHART_CONFIG.CURRENT_PRICE_LINE_STYLE,
  timeframe,
}: UseCurrentPriceLineRendererProps): UseCurrentPriceLineRendererReturn => {
  const renderLine = useCallback((): void => {
    const current = enabled && manager ? locateCurrentPrice(manager) : null;
    if (!current) return;

    const { ctx, chartWidth, lastKline, y } = current;
    ctx.save();
    ctx.strokeStyle = isKlineBullishInclusive(lastKline) ? colors.bullish : colors.bearish;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(LINE_STYLE_DASHES[lineStyle]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(chartWidth, y);
    ctx.stroke();
    ctx.restore();
  }, [enabled, manager, colors, lineWidth, lineStyle]);

  const renderLabel = useCallback((): void => {
    const current = manager ? locateCurrentPrice(manager) : null;
    if (!current) return;

    const { ctx, chartWidth, lastKline, price, y } = current;
    const countdown = timeframe ? formatCountdown(secondsUntil(lastKline.closeTime)) : null;
    const fillColor = isKlineBullishInclusive(lastKline) ? colors.bullish : colors.bearish;
    drawCurrentPriceTag({
      ctx,
      priceText: formatChartPrice(price),
      timerText: countdown,
      y,
      x: chartWidth,
      fillColor,
      fixedWidth: CHART_CONFIG.CANVAS_PADDING_RIGHT,
    });
  }, [manager, colors, timeframe]);

  const render = useCallback((): void => {
    renderLine();
    renderLabel();
  }, [renderLine, renderLabel]);

  return { render, renderLine, renderLabel };
};
