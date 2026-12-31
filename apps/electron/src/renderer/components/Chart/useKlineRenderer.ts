import type { Kline } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG } from '@shared/constants';
import { getKlineClose, getKlineHigh, getKlineLow, getKlineOpen } from '@marketmind/types';
import type { MutableRefObject } from 'react';
import { useCallback } from 'react';
import { isKlineBullishInclusive } from './utils/klineColor';

export interface UseKlineRendererProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  enabled?: boolean;
  klineWickWidth?: number;
  hoveredKlineIndexRef?: MutableRefObject<number | undefined>;
}

export interface UseKlineRendererReturn {
  render: () => void;
}

export const useKlineRenderer = ({
  manager,
  colors,
  enabled = true,
  klineWickWidth,
  hoveredKlineIndexRef,
}: UseKlineRendererProps): UseKlineRendererReturn => {
  const render = useCallback((): void => {
    if (!manager || !enabled) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();
    const viewport = manager.getViewport();

    if (!ctx || !dimensions) return;

    const visibleKlines = manager.getVisibleKlines();
    const { klineWidth } = viewport;
    const { chartWidth, chartHeight } = dimensions;

    const visibleRange = viewport.end - viewport.start;
    const widthPerKline = chartWidth / visibleRange;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, chartWidth, chartHeight);
    ctx.clip();

    const baseWickWidth = klineWickWidth ?? CHART_CONFIG.KLINE_WICK_WIDTH;
    const scaledWickWidth = klineWidth > 100
      ? Math.max(baseWickWidth, Math.round(klineWidth / 30))
      : baseWickWidth;

    interface KlineDraw {
      klineX: number;
      bodyTop: number;
      bodyHeight: number;
      wickX: number;
      wickTop: number;
      wickBottom: number;
      bodyY: number;
      isBullish: boolean;
      isHovered: boolean;
      kline: Kline;
    }

    const bullishDraws: KlineDraw[] = [];
    const bearishDraws: KlineDraw[] = [];
    const hoveredDraws: KlineDraw[] = [];

    for (let i = 0; i < visibleKlines.length; i++) {
      const kline = visibleKlines[i]!;
      const actualIndex = Math.floor(viewport.start) + i;
      const x = manager.indexToX(actualIndex);
      if (x + klineWidth < 0 || x > chartWidth) continue;

      const klineX = x + (widthPerKline - klineWidth) / 2;
      const open = getKlineOpen(kline);
      const close = getKlineClose(kline);
      const openY = manager.priceToY(open);
      const closeY = manager.priceToY(close);
      const highY = manager.priceToY(getKlineHigh(kline));
      const lowY = manager.priceToY(getKlineLow(kline));
      const isBullish = isKlineBullishInclusive(kline);

      const hoveredIdx = hoveredKlineIndexRef?.current;
      const isHovered = hoveredIdx === actualIndex;

      const bodyTop = Math.min(openY, closeY);
      const bodyHeight = Math.max(openY, closeY) - bodyTop;
      const wickTop = Math.min(highY, lowY);
      const wickBottom = Math.max(highY, lowY);

      const draw: KlineDraw = {
        klineX,
        bodyTop,
        bodyHeight,
        wickX: klineX + klineWidth / 2,
        wickTop,
        wickBottom,
        bodyY: openY,
        isBullish,
        isHovered,
        kline,
      };

      if (isHovered) hoveredDraws.push(draw);
      else if (isBullish) bullishDraws.push(draw);
      else bearishDraws.push(draw);
    }

    const strokeBatch = (list: KlineDraw[], color: string): void => {
      if (list.length === 0) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = scaledWickWidth;
      ctx.beginPath();
      for (const d of list) {
        if (d.wickTop < d.bodyTop) {
          ctx.moveTo(d.wickX, d.wickTop);
          ctx.lineTo(d.wickX, d.bodyTop);
        }
        if (d.wickBottom > d.bodyTop + d.bodyHeight) {
          ctx.moveTo(d.wickX, d.bodyTop + d.bodyHeight);
          ctx.lineTo(d.wickX, d.wickBottom);
        }
      }
      ctx.stroke();
    };

    const fillBatch = (list: KlineDraw[], color: string): void => {
      if (list.length === 0) return;
      ctx.fillStyle = color;
      for (const d of list) {
        // Near-doji bodies (open ≈ close, with a sub-pixel delta)
        // render as an invisible sliver if drawn at their true height.
        // Force a minimum thickness equal to the wick width so the
        // body remains perceptible at the user's pixel density.
        if (d.bodyHeight >= scaledWickWidth) {
          ctx.fillRect(d.klineX, d.bodyTop, klineWidth, d.bodyHeight);
        } else {
          ctx.fillRect(d.klineX, d.bodyY - scaledWickWidth / 2, klineWidth, scaledWickWidth);
        }
      }
    };

    strokeBatch(bullishDraws, colors.bullish);
    strokeBatch(bearishDraws, colors.bearish);
    fillBatch(bullishDraws, colors.bullish);
    fillBatch(bearishDraws, colors.bearish);

    for (const d of hoveredDraws) {
      const color = d.isBullish ? colors.bullish : colors.bearish;
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.strokeStyle = color;
      ctx.lineWidth = scaledWickWidth;
      ctx.beginPath();
      if (d.wickTop < d.bodyTop) {
        ctx.moveTo(d.wickX, d.wickTop);
        ctx.lineTo(d.wickX, d.bodyTop);
      }
      if (d.wickBottom > d.bodyTop + d.bodyHeight) {
        ctx.moveTo(d.wickX, d.bodyTop + d.bodyHeight);
        ctx.lineTo(d.wickX, d.wickBottom);
      }
      ctx.stroke();
      ctx.fillStyle = color;
      if (d.bodyHeight >= scaledWickWidth) {
        ctx.fillRect(d.klineX, d.bodyTop, klineWidth, d.bodyHeight);
      } else {
        ctx.fillRect(d.klineX, d.bodyY - scaledWickWidth / 2, klineWidth, scaledWickWidth);
      }
      ctx.restore();
    }

    ctx.restore();
  }, [manager, colors, enabled, klineWickWidth, hoveredKlineIndexRef]);

  return { render };
};
