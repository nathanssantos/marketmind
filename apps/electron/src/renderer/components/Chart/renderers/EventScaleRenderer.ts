import { TIME_MS, type MarketEvent } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { drawFlag } from '@renderer/services/calendar';
import { CHART_CONFIG } from '@shared/constants';
import { averageKlineIntervalMs } from '../klineInterval';

const ICON_SPACING = 4;

interface EventScale {
  events: MarketEvent[];
  rowY: number;
  chartWidth: number;
  backgroundColor: string;
  borderColor: string;
}

export const drawEventScale = (
  ctx: CanvasRenderingContext2D,
  manager: CanvasManager,
  { events, rowY, chartWidth, backgroundColor, borderColor }: EventScale,
): void => {
  if (events.length === 0) return;

  const klines = manager.getKlines();
  if (klines.length === 0) return;

  const intervalMs = averageKlineIntervalMs(klines) ?? TIME_MS.MINUTE;

  ctx.save();

  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, rowY, chartWidth, CHART_CONFIG.EVENT_ROW_HEIGHT);

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, rowY);
  ctx.lineTo(chartWidth, rowY);
  ctx.stroke();

  const iconSize = CHART_CONFIG.EVENT_ICON_SIZE;
  const iconY = rowY + CHART_CONFIG.EVENT_ROW_HEIGHT / 2;
  const visibleFlags = events
    .map(({ flag, timestamp }) => ({ flag, x: manager.indexToCenterX(manager.timestampToIndex(timestamp, intervalMs)) }))
    .filter(({ x }) => x >= 0 && x <= chartWidth)
    .toSorted((a, b) => a.x - b.x);

  let lastDrawnX = -Infinity;

  for (const { flag, x } of visibleFlags) {
    if (x - lastDrawnX < iconSize + ICON_SPACING) continue;
    if (drawFlag(ctx, flag, { x, y: iconY, height: iconSize })) lastDrawnX = x;
  }

  ctx.restore();
};
