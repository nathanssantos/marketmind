import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { OHLCSnapIndicator } from '../useDrawingInteraction';

const SNAP_INDICATOR_RADIUS = 4;
const SNAP_LABEL_FONT = '10px sans-serif';
const SNAP_LABEL_OFFSET_X = 8;
const SNAP_LABEL_OFFSET_Y = -8;

const OHLC_LABELS: Record<OHLCSnapIndicator['ohlcType'], string> = {
  open: 'O',
  high: 'H',
  low: 'L',
  close: 'C',
  handle: '',
};

export const renderSnapIndicator = (ctx: CanvasRenderingContext2D, snap: OHLCSnapIndicator, colors: ChartThemeColors): void => {
  ctx.save();

  ctx.beginPath();
  ctx.arc(snap.x, snap.y, SNAP_INDICATOR_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = colors.drawing.snapIndicator;
  ctx.fill();

  ctx.font = SNAP_LABEL_FONT;
  ctx.fillStyle = colors.drawing.snapLabel;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(OHLC_LABELS[snap.ohlcType], snap.x + SNAP_LABEL_OFFSET_X, snap.y + SNAP_LABEL_OFFSET_Y);

  ctx.restore();
};
