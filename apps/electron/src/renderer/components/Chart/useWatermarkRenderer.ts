import type { MarketType } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useCallback } from 'react';

const MIN_FONT_SIZE = 24;
const MAX_FONT_SIZE = 96;
const FONT_SIZE_RATIO = 0.12;
const LINE_OFFSET_RATIO = 0.4;
const WATERMARK_ALPHA = 0.05;

export interface UseWatermarkRendererProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  symbol?: string;
  timeframe?: string;
  marketType?: MarketType;
  enabled?: boolean;
}

export interface UseWatermarkRendererReturn {
  render: () => void;
}

export const useWatermarkRenderer = ({
  manager,
  colors,
  symbol,
  timeframe,
  marketType,
  enabled = true,
}: UseWatermarkRendererProps): UseWatermarkRendererReturn => {
  const render = useCallback((): void => {
    if (!manager || !enabled || !symbol) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();

    if (!ctx || !dimensions) return;

    const { chartWidth, chartHeight } = dimensions;

    const mainText = timeframe ? `${symbol} ${timeframe}` : symbol;
    const proportionalFontSize = Math.min(chartWidth, chartHeight) * FONT_SIZE_RATIO;
    const fontSize = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, proportionalFontSize));
    const centerX = chartWidth / 2;
    const centerY = chartHeight / 2;

    ctx.save();
    ctx.globalAlpha = WATERMARK_ALPHA;
    ctx.fillStyle = colors.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const isFutures = marketType === 'FUTURES';
    const lineOffset = isFutures ? fontSize * LINE_OFFSET_RATIO : 0;
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.fillText(mainText, centerX, centerY - lineOffset);

    if (isFutures) {
      ctx.font = `bold ${fontSize / 2}px sans-serif`;
      ctx.fillText(marketType, centerX, centerY + lineOffset);
    }

    ctx.restore();
  }, [manager, colors, symbol, timeframe, marketType, enabled]);

  return { render };
};
