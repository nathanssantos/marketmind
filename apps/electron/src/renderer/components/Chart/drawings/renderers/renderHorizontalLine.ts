import type { HorizontalLineDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS } from '@marketmind/chart-studies';
import { applyDrawingStyle } from '@renderer/utils/canvas/canvasHelpers';
import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { LINE_DASHES } from '@shared/constants';
import { formatDrawingPrice } from './drawingPriceFormat';
import type { DrawingToRender } from './drawingToRender';

const PRICE_TAG_WIDTH = 64;
const TAG_DECIMALS_BELOW_ONE = 8;

export const renderHorizontalLine = ({ ctx, drawing, mapper, isSelected, chartWidth }: DrawingToRender<HorizontalLineDrawing>): void => {
  const y = mapper.priceToY(drawing.price);

  ctx.save();
  applyDrawingStyle({ ctx, drawing, isSelected, defaultColor: DRAWING_COLORS.horizontalLine });
  ctx.setLineDash([...LINE_DASHES.STANDARD]);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(chartWidth, y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
};

export const renderHorizontalLineTag = (
  ctx: CanvasRenderingContext2D,
  drawing: HorizontalLineDrawing,
  mapper: CoordinateMapper,
  chartWidth: number,
  chartHeight: number,
): void => {
  const y = mapper.priceToY(drawing.price);
  if (y < 0 || y > chartHeight) return;

  const tagFill = drawing.color ?? DRAWING_COLORS.horizontalLine;
  drawPriceTag({
    ctx,
    priceText: formatDrawingPrice(drawing.price, TAG_DECIMALS_BELOW_ONE),
    y,
    x: chartWidth,
    fillColor: tagFill,
    fixedWidth: PRICE_TAG_WIDTH,
  });
};
