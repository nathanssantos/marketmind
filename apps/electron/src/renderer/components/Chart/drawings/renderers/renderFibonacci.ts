import type { FibonacciDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS, GOLDEN_ZONE_END, GOLDEN_ZONE_START, fibonacciLinesOf, resolveDrawingIndex } from '@marketmind/chart-studies';
import { getLevelColor as getFibLevelColor, FIBONACCI_DEFAULT_COLOR } from '@marketmind/fibonacci';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { formatChartPrice } from '@renderer/utils/formatters';
import { CANVAS_FONTS, INDICATOR_COLORS, LINE_DASHES } from '@shared/constants';

type FibonacciLine = ReturnType<typeof fibonacciLinesOf>[number];

const SWING_LINE_WIDTH = 2;
const SWING_POINT_RADIUS = 4;
const SWING_POINT_COLOR = 'rgba(180, 180, 180, 0.9)';
const FULL_CIRCLE = Math.PI * 2;
const LINE_WIDTH = 1;
const LABEL_OFFSET_X = 4;
const LABEL_OFFSET_Y = 10;
const GOLDEN_EXTENSION = 1.618;
const GOLDEN_LEVELS = new Set([GOLDEN_ZONE_END, GOLDEN_ZONE_START, GOLDEN_EXTENSION]);
const KEY_LEVELS = new Set([0, 1]);

const lineColorOf = (level: number, themeColors: ChartThemeColors): string => {
  if (GOLDEN_LEVELS.has(level)) return themeColors.drawing?.fibGolden ?? INDICATOR_COLORS.FIBONACCI_GOLDEN;
  if (KEY_LEVELS.has(level)) return themeColors.drawing?.fibKeyLevel ?? INDICATOR_COLORS.FIBONACCI_KEY_LEVEL;
  return getFibLevelColor(level, themeColors.fibonacci, FIBONACCI_DEFAULT_COLOR);
};

const drawSwingPoint = (ctx: CanvasRenderingContext2D, x: number, y: number): void => {
  ctx.beginPath();
  ctx.arc(x, y, SWING_POINT_RADIUS, 0, FULL_CIRCLE);
  ctx.fill();
};

const drawLevelLabel = (
  ctx: CanvasRenderingContext2D,
  { level, label, price }: FibonacciLine,
  direction: FibonacciDrawing['direction'],
  x: number,
  y: number,
  color: string,
): void => {
  if (label === undefined) return;
  const isBelowItsLine = level === GOLDEN_ZONE_START && direction === 'down';

  ctx.fillStyle = color;
  ctx.font = CANVAS_FONTS.SMALL;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${label} (${formatChartPrice(price)})`, x, isBelowItsLine ? y + LABEL_OFFSET_Y : y - LABEL_OFFSET_Y);
};

export const renderFibonacci = (
  ctx: CanvasRenderingContext2D,
  drawing: FibonacciDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
  chartHeight: number,
  chartWidth: number,
  themeColors: ChartThemeColors,
): void => {
  const lowIndex = resolveDrawingIndex(drawing.swingLowIndex, drawing.swingLowTime, mapper);
  const highIndex = resolveDrawingIndex(drawing.swingHighIndex, drawing.swingHighTime, mapper);
  const lowX = mapper.indexToCenterX(lowIndex);
  const lowY = mapper.priceToY(drawing.swingLowPrice);
  const highX = mapper.indexToCenterX(highIndex);
  const highY = mapper.priceToY(drawing.swingHighPrice);
  const linesStartX = highIndex > lowIndex ? lowX : highX;

  ctx.save();

  ctx.strokeStyle = isSelected ? DRAWING_COLORS.selected : (drawing.color ?? DRAWING_COLORS.fibonacci);
  ctx.lineWidth = SWING_LINE_WIDTH;
  ctx.setLineDash([...LINE_DASHES.FIBONACCI_SWING]);
  ctx.beginPath();
  ctx.moveTo(lowX, lowY);
  ctx.lineTo(highX, highY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = isSelected ? DRAWING_COLORS.selected : SWING_POINT_COLOR;
  drawSwingPoint(ctx, lowX, lowY);
  drawSwingPoint(ctx, highX, highY);

  for (const line of fibonacciLinesOf(drawing)) {
    const y = mapper.priceToY(line.price);
    if (y < 0 || y > chartHeight) continue;

    const color = lineColorOf(line.level, themeColors);
    ctx.strokeStyle = color;
    ctx.lineWidth = LINE_WIDTH;
    ctx.setLineDash([...LINE_DASHES.FIBONACCI]);
    ctx.beginPath();
    ctx.moveTo(linesStartX, y);
    ctx.lineTo(chartWidth, y);
    ctx.stroke();
    ctx.setLineDash([]);

    drawLevelLabel(ctx, line, drawing.direction, linesStartX + LABEL_OFFSET_X, y, color);
  }

  ctx.restore();
};
