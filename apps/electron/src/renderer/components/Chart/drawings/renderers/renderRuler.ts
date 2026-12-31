import type { RulerDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { applyDrawingStyle, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { LINE_DASHES } from '@shared/constants';
import { MEASUREMENT_BACKGROUND, MEASUREMENT_FONT, MEASUREMENT_PADDING, measurementLabelOf } from './measurement';

const LABEL_HEIGHT = 16;

export const renderRuler = (
  ctx: CanvasRenderingContext2D,
  drawing: RulerDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
  colors: { bullish: string; bearish: string },
  themeColors?: ChartThemeColors,
  barsLabel = 'bars',
): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);

  const isPositive = drawing.endPrice >= drawing.startPrice;
  const defaultColor = isPositive ? colors.bullish : colors.bearish;

  ctx.save();
  applyDrawingStyle(ctx, drawing, isSelected, defaultColor);
  ctx.setLineDash([...LINE_DASHES.RULER]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.font = MEASUREMENT_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';

  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  const label = measurementLabelOf(drawing, barsLabel);

  const textWidth = ctx.measureText(label).width;
  ctx.fillStyle = themeColors?.drawing?.labelBg ?? MEASUREMENT_BACKGROUND;
  ctx.fillRect(midX - MEASUREMENT_PADDING, midY - LABEL_HEIGHT - MEASUREMENT_PADDING, textWidth + MEASUREMENT_PADDING * 2, LABEL_HEIGHT + MEASUREMENT_PADDING);
  ctx.fillStyle = isPositive ? colors.bullish : colors.bearish;
  ctx.fillText(label, midX, midY - MEASUREMENT_PADDING);

  ctx.restore();
};
