import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { dashPattern } from '../../dashPattern';
import { averageKlineIntervalMs } from '../../klineInterval';
import { drawZoneArea } from './drawZoneArea';
import { firstIntervalMinutes, orbZonesOf, type MergedORBZone } from './orbZones';
import { saveAndClipToPriceArea } from './priceArea';
import type { GenericRenderer } from './types';
import { numberParam } from './types';

const ORB_FILL_ALPHA = 0.08;
const ORB_LINE_ALPHA = 0.6;
const ORB_MID_ALPHA = 0.3;
const ORB_LINE_DASH = dashPattern({ dash: 6, gap: 3 });
const ORB_MID_DASH = dashPattern({ dash: 2, gap: 4 });
const ORB_LABEL_FONT = '9px sans-serif';
const LABEL_GAP_X = 3;
const LABEL_GAP_Y = 2;
const DEFAULT_ORB_PERIOD_MINUTES = 15;
const COARSEST_INTERVAL_MINUTES = 15;

interface ZoneLabel extends Pick<MergedORBZone, 'names' | 'color'> {
  x: number;
  y: number;
}

const drawZone = (ctx: CanvasRenderingContext2D, manager: CanvasManager, zone: MergedORBZone, intervalMs: number): ZoneLabel | null => {
  const dimensions = manager.getDimensions();
  if (!dimensions) return null;
  const { chartWidth, chartHeight } = dimensions;
  const { color, names } = zone;

  const openingRangeEndX = manager.timestampToX(zone.orbEndTimestamp, intervalMs);
  const sessionEndX = manager.timestampToX(zone.sessionCloseTimestamp, intervalMs);
  const left = Math.max(0, Math.min(openingRangeEndX, sessionEndX));
  const right = Math.min(chartWidth, Math.max(openingRangeEndX, sessionEndX));
  if (right <= left) return null;

  const highY = manager.priceToY(zone.high);
  const lowY = manager.priceToY(zone.low);
  const midY = manager.priceToY(zone.mid);
  const topY = Math.min(highY, lowY);
  if (topY > chartHeight || Math.max(highY, lowY) < 0) return null;

  drawZoneArea(ctx, {
    left,
    right,
    topY: highY,
    bottomY: lowY,
    fillColor: color,
    fillAlpha: ORB_FILL_ALPHA,
    borderColor: color,
    borderAlpha: ORB_LINE_ALPHA,
    borderDash: ORB_LINE_DASH,
  });

  ctx.globalAlpha = ORB_MID_ALPHA;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(ORB_MID_DASH);
  ctx.beginPath();
  ctx.moveTo(left, midY);
  ctx.lineTo(right, midY);
  ctx.stroke();
  ctx.setLineDash([]);

  return { x: left + LABEL_GAP_X, y: topY - LABEL_GAP_Y, names, color };
};

const drawLabels = (ctx: CanvasRenderingContext2D, labels: ZoneLabel[]): void => {
  ctx.globalAlpha = ORB_LINE_ALPHA;
  ctx.font = ORB_LABEL_FONT;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  for (const { x, y, names, color } of labels) {
    ctx.fillStyle = color;
    ctx.fillText(`ORB ${names.join(' / ')}`, x, y);
  }
};

export const renderORB: GenericRenderer = ({ manager, external }, input) => {
  const events = external?.marketEvents;
  if (!events || events.length === 0) return;

  const klines = manager.getKlines();
  const intervalMinutes = firstIntervalMinutes(klines);
  if (intervalMinutes <= 0 || intervalMinutes >= COARSEST_INTERVAL_MINUTES) return;

  const zones = orbZonesOf(events, klines, numberParam(input, 'orbPeriodMinutes') ?? DEFAULT_ORB_PERIOD_MINUTES);
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  const intervalMs = averageKlineIntervalMs(klines);
  if (zones.length === 0 || !canvasCtx || !dimensions || intervalMs === null) return;

  saveAndClipToPriceArea(canvasCtx, dimensions);
  const labels: ZoneLabel[] = [];
  for (const zone of zones) {
    const label = drawZone(canvasCtx, manager, zone, intervalMs);
    if (label) labels.push(label);
  }
  drawLabels(canvasCtx, labels);
  canvasCtx.restore();
};
