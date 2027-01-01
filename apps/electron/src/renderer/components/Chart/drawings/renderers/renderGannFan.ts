import type { GannFanDrawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS, DEFAULT_LINE_WIDTH, GANN_ANGLES } from '@marketmind/chart-studies';
import { extendRayToEdge, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';
import { CANVAS_FONTS } from '@shared/constants';
import type { DrawingToRender } from './drawingToRender';

const LABEL_OFFSET = 4;
const LABEL_DISTANCE = 30;
const LABEL_ALPHA = 0.7;
const MAIN_ANGLE_SLOPE = 1;
const SECONDARY_ANGLE_ALPHA = 0.6;
const SECONDARY_ANGLE_WIDTH_RATIO = 0.6;

const lineWidthOf = (isMainAngle: boolean, isSelected: boolean, baseWidth: number): number => {
  if (isMainAngle) return isSelected ? baseWidth + 1 : baseWidth;
  return isSelected ? baseWidth : baseWidth * SECONDARY_ANGLE_WIDTH_RATIO;
};

interface AngleLabel {
  ctx: CanvasRenderingContext2D;
  ratio: string;
  originX: number;
  originY: number;
  dx: number;
  dy: number;
}

const drawAngleLabel = ({ ctx, ratio, originX, originY, dx, dy }: AngleLabel): void => {
  const length = Math.sqrt(dx * dx + dy * dy);
  if (length === 0) return;
  const x = originX + (dx / length) * LABEL_DISTANCE;
  const y = originY + (dy / length) * LABEL_DISTANCE;
  ctx.fillText(ratio, x + LABEL_OFFSET, y - LABEL_OFFSET);
};

export const renderGannFan = ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }: DrawingToRender<GannFanDrawing>): void => {
  const { x1: originX, y1: originY, x2: referenceX, y2: referenceY } = mapTwoPointCoords(drawing, mapper);

  const dx = referenceX - originX;
  const referenceDy = referenceY - originY;
  if (dx === 0 && referenceDy === 0) return;

  const baseWidth = drawing.lineWidth ?? DEFAULT_LINE_WIDTH;
  const color = isSelected ? DRAWING_COLORS.selected : (drawing.color ?? DRAWING_COLORS.gannFan);

  ctx.save();

  for (const { ratio, slope } of GANN_ANGLES) {
    const dy = referenceDy * slope;
    const [endX, endY] = extendRayToEdge({
      startX: originX,
      startY: originY,
      throughX: originX + dx,
      throughY: originY + dy,
      chartWidth,
      chartHeight,
    });

    const isMainAngle = slope === MAIN_ANGLE_SLOPE;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidthOf(isMainAngle, isSelected, baseWidth);
    ctx.globalAlpha = isMainAngle ? 1 : SECONDARY_ANGLE_ALPHA;

    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    ctx.globalAlpha = LABEL_ALPHA;
    ctx.font = CANVAS_FONTS.LABEL;
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    drawAngleLabel({ ctx, ratio, originX, originY, dx, dy });
  }

  ctx.restore();
};
