import { calculateFVG } from '@marketmind/trading-core';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { INDICATOR_COLORS } from '@shared/constants';
import { drawZoneArea } from './drawZoneArea';
import { saveAndClipToPriceArea } from './priceArea';
import type { GenericRenderer } from './types';

const GAP_BORDER_DASH = [4, 2];
const GAP_LOOKAHEAD_KLINES = 50;

type FairValueGap = ReturnType<typeof calculateFVG>['gaps'][number];

const drawGap = (ctx: CanvasRenderingContext2D, manager: CanvasManager, colors: ChartThemeColors, gap: FairValueGap): void => {
  const dimensions = manager.getDimensions();
  if (!dimensions) return;
  const { chartWidth, chartHeight } = dimensions;

  const left = Math.max(0, manager.indexToX(gap.index));
  const topY = manager.priceToY(gap.high);
  const bottomY = manager.priceToY(gap.low);
  if (left >= chartWidth || topY > chartHeight || bottomY < 0) return;

  const isBullish = gap.type === 'bullish';
  drawZoneArea(ctx, {
    left,
    right: chartWidth,
    topY,
    bottomY,
    fillColor: isBullish
      ? (colors.fvg?.bullish ?? INDICATOR_COLORS.FVG_BULLISH)
      : (colors.fvg?.bearish ?? INDICATOR_COLORS.FVG_BEARISH),
    borderColor: isBullish
      ? (colors.fvg?.bullishBorder ?? INDICATOR_COLORS.FVG_BULLISH_BORDER)
      : (colors.fvg?.bearishBorder ?? INDICATOR_COLORS.FVG_BEARISH_BORDER),
    borderDash: GAP_BORDER_DASH,
  });
};

export const renderFVG: GenericRenderer = ({ manager, colors }) => {
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  const klines = manager.getKlines();
  if (!canvasCtx || !dimensions || klines.length === 0) return;

  const { gaps } = calculateFVG(klines);
  if (gaps.length === 0) return;

  const lastIndex = Math.ceil(manager.getViewport().end) + GAP_LOOKAHEAD_KLINES;
  saveAndClipToPriceArea(canvasCtx, dimensions);
  for (const gap of gaps) {
    if (!gap.filled && gap.index <= lastIndex) drawGap(canvasCtx, manager, colors, gap);
  }
  canvasCtx.restore();
};
