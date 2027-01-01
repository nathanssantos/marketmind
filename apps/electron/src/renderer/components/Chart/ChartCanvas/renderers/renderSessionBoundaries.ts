import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { INDICATOR_COLORS } from '@shared/constants';
import { dashPattern } from '../../dashPattern';
import { averageKlineIntervalMs } from '../../klineInterval';
import { saveAndClipToPriceArea } from './priceArea';
import { buildSessionWindows, type SessionWindow } from './sessionWindows';
import type { GenericRenderer } from './types';

const SESSION_LINE_ALPHA = 0.35;
const SESSION_LINE_DASH = dashPattern({ dash: 6, gap: 4 });
const OVERLAP_ALPHA_PER_SESSION = 0.02;
const FEWEST_OVERLAPPING_SESSIONS = 2;

const drawBoundaries = (ctx: CanvasRenderingContext2D, manager: CanvasManager, windows: SessionWindow[], intervalMs: number): void => {
  const dimensions = manager.getDimensions();
  if (!dimensions) return;
  const { chartWidth, chartHeight } = dimensions;
  const drawnPixels = new Set<number>();

  const drawBoundaryAt = (timestamp: number): void => {
    const x = manager.timestampToX(timestamp, intervalMs);
    const pixel = Math.round(x);
    if (pixel < 0 || pixel > chartWidth || drawnPixels.has(pixel)) return;
    drawnPixels.add(pixel);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, chartHeight);
    ctx.stroke();
  };

  ctx.globalAlpha = SESSION_LINE_ALPHA;
  ctx.lineWidth = 1;
  ctx.setLineDash(SESSION_LINE_DASH);
  for (const { color, openTimestamp, closeTimestamp } of windows) {
    ctx.strokeStyle = color;
    drawBoundaryAt(openTimestamp);
    drawBoundaryAt(closeTimestamp);
  }
  ctx.setLineDash([]);
};

const countSessionsByPixel = (manager: CanvasManager, windows: SessionWindow[], intervalMs: number, chartWidth: number): Uint8Array => {
  const sessionsByPixel = new Uint8Array(chartWidth);
  for (const { openTimestamp, closeTimestamp } of windows) {
    const openX = manager.timestampToX(openTimestamp, intervalMs);
    const closeX = manager.timestampToX(closeTimestamp, intervalMs);
    const firstPixel = Math.max(0, Math.floor(Math.min(openX, closeX)));
    const endPixel = Math.min(chartWidth, Math.ceil(Math.max(openX, closeX)));
    for (let pixel = firstPixel; pixel < endPixel; pixel++) sessionsByPixel[pixel] = (sessionsByPixel[pixel] ?? 0) + 1;
  }
  return sessionsByPixel;
};

const shadeOverlaps = (ctx: CanvasRenderingContext2D, sessionsByPixel: Uint8Array, chartWidth: number, chartHeight: number): void => {
  let left = 0;
  while (left < chartWidth) {
    const sessionCount = sessionsByPixel[left] ?? 0;
    let right = left + 1;
    while (right < chartWidth && sessionsByPixel[right] === sessionCount) right++;
    if (sessionCount >= FEWEST_OVERLAPPING_SESSIONS) {
      ctx.globalAlpha = OVERLAP_ALPHA_PER_SESSION * sessionCount;
      ctx.fillStyle = INDICATOR_COLORS.LABEL_TEXT;
      ctx.fillRect(left, 0, right - left, chartHeight);
    }
    left = right;
  }
};

export const renderSessionBoundaries: GenericRenderer = ({ manager, external }) => {
  const events = external?.marketEvents;
  if (!events || events.length === 0) return;

  const windows = buildSessionWindows(events);
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  const intervalMs = averageKlineIntervalMs(manager.getKlines());
  if (windows.length === 0 || !canvasCtx || !dimensions || intervalMs === null) return;

  const { chartWidth, chartHeight } = dimensions;
  saveAndClipToPriceArea(canvasCtx, dimensions);
  drawBoundaries(canvasCtx, manager, windows, intervalMs);
  shadeOverlaps(canvasCtx, countSessionsByPixel(manager, windows, intervalMs, chartWidth), chartWidth, chartHeight);
  canvasCtx.restore();
};
