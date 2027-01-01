import { getKlineClose, getKlineHigh, getKlineLow, getKlineOpen } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG } from '@shared/constants';
import type { RefObject } from 'react';
import { useCallback } from 'react';
import { isKlineBullishInclusive } from './utils/klineColor';

const WIDE_KLINE_WIDTH = 100;
const WIDE_KLINE_TO_WICK_RATIO = 30;
const HOVER_GLOW_BLUR = 8;

export interface UseKlineRendererProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  enabled?: boolean;
  klineWickWidth?: number;
  hoveredKlineIndexRef?: RefObject<number | undefined>;
}

export interface UseKlineRendererReturn {
  render: () => void;
}

interface KlineShape {
  bodyX: number;
  bodyTop: number;
  bodyBottom: number;
  openY: number;
  wickX: number;
  wickTop: number;
  wickBottom: number;
}

const wickWidthFor = (klineWidth: number, baseWickWidth: number): number =>
  klineWidth > WIDE_KLINE_WIDTH ? Math.max(baseWickWidth, Math.round(klineWidth / WIDE_KLINE_TO_WICK_RATIO)) : baseWickWidth;

const strokeWicks = (ctx: CanvasRenderingContext2D, shapes: KlineShape[], color: string, wickWidth: number): void => {
  if (shapes.length === 0) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = wickWidth;
  ctx.beginPath();
  for (const { wickX, wickTop, wickBottom, bodyTop, bodyBottom } of shapes) {
    if (wickTop < bodyTop) {
      ctx.moveTo(wickX, wickTop);
      ctx.lineTo(wickX, bodyTop);
    }
    if (wickBottom > bodyBottom) {
      ctx.moveTo(wickX, bodyBottom);
      ctx.lineTo(wickX, wickBottom);
    }
  }
  ctx.stroke();
};

const fillBodies = (ctx: CanvasRenderingContext2D, shapes: KlineShape[], color: string, klineWidth: number, minHeight: number): void => {
  if (shapes.length === 0) return;
  ctx.fillStyle = color;
  for (const { bodyX, bodyTop, bodyBottom, openY } of shapes) {
    const bodyHeight = bodyBottom - bodyTop;
    if (bodyHeight >= minHeight) ctx.fillRect(bodyX, bodyTop, klineWidth, bodyHeight);
    else ctx.fillRect(bodyX, openY - minHeight / 2, klineWidth, minHeight);
  }
};

export const useKlineRenderer = ({
  manager,
  colors,
  enabled = true,
  klineWickWidth = CHART_CONFIG.KLINE_WICK_WIDTH,
  hoveredKlineIndexRef,
}: UseKlineRendererProps): UseKlineRendererReturn => {
  const render = useCallback((): void => {
    if (!manager || !enabled) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();
    if (!ctx || !dimensions) return;

    const { klineWidth, start, end } = manager.getViewport();
    const { chartWidth, chartHeight } = dimensions;
    const bodyOffsetX = (chartWidth / (end - start) - klineWidth) / 2;
    const wickWidth = wickWidthFor(klineWidth, klineWickWidth);
    const hoveredIndex = hoveredKlineIndexRef?.current;

    const bullishShapes: KlineShape[] = [];
    const bearishShapes: KlineShape[] = [];
    let hoveredShape: KlineShape | null = null;
    let hoveredColor = colors.bullish;

    let index = Math.floor(start) - 1;
    for (const kline of manager.getVisibleKlines()) {
      index += 1;
      const x = manager.indexToX(index);
      if (x + klineWidth < 0 || x > chartWidth) continue;

      const openY = manager.priceToY(getKlineOpen(kline));
      const closeY = manager.priceToY(getKlineClose(kline));
      const highY = manager.priceToY(getKlineHigh(kline));
      const lowY = manager.priceToY(getKlineLow(kline));
      const isBullish = isKlineBullishInclusive(kline);
      const bodyX = x + bodyOffsetX;
      const shape: KlineShape = {
        bodyX,
        bodyTop: Math.min(openY, closeY),
        bodyBottom: Math.max(openY, closeY),
        openY,
        wickX: bodyX + klineWidth / 2,
        wickTop: Math.min(highY, lowY),
        wickBottom: Math.max(highY, lowY),
      };

      if (index === hoveredIndex) {
        hoveredShape = shape;
        hoveredColor = isBullish ? colors.bullish : colors.bearish;
      } else (isBullish ? bullishShapes : bearishShapes).push(shape);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, chartWidth, chartHeight);
    ctx.clip();

    strokeWicks(ctx, bullishShapes, colors.bullish, wickWidth);
    strokeWicks(ctx, bearishShapes, colors.bearish, wickWidth);
    fillBodies(ctx, bullishShapes, colors.bullish, klineWidth, wickWidth);
    fillBodies(ctx, bearishShapes, colors.bearish, klineWidth, wickWidth);

    if (hoveredShape) {
      ctx.save();
      ctx.shadowColor = hoveredColor;
      ctx.shadowBlur = HOVER_GLOW_BLUR;
      strokeWicks(ctx, [hoveredShape], hoveredColor, wickWidth);
      fillBodies(ctx, [hoveredShape], hoveredColor, klineWidth, wickWidth);
      ctx.restore();
    }

    ctx.restore();
  }, [manager, colors, enabled, klineWickWidth, hoveredKlineIndexRef]);

  return { render };
};
