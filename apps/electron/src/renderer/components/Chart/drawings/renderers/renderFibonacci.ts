import type { FibonacciDrawing, FibonacciLevel, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS } from '@marketmind/chart-studies';
import { getLevelColor as getFibLevelColor, FIBONACCI_DEFAULT_COLOR } from '@marketmind/fibonacci';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { resolveDrawingIndex } from '@renderer/utils/canvas/canvasHelpers';
import { formatChartPrice } from '@renderer/utils/formatters';
import { CANVAS_FONTS, INDICATOR_COLORS, LINE_DASHES } from '@shared/constants';
import { fibonacciPriceAt } from '../fibonacciPriceAt';

const SWING_LINE_WIDTH = 2;
const SWING_POINT_RADIUS = 4;
const FULL_CIRCLE = Math.PI * 2;
const LINE_WIDTH = 1;
const LABEL_OFFSET_X = 4;
const LABEL_OFFSET_Y = 10;
const HIDDEN_LEVELS = new Set([0.886, 1.382]);
const GOLDEN_ZONE_START = 0.382;
const GOLDEN_ZONE_END = 0.35;
const GOLDEN_LEVELS = new Set([GOLDEN_ZONE_END, GOLDEN_ZONE_START, 1.618]);
const KEY_LEVELS = new Set([0, 1]);

const goldenZoneEndOf = ({ swingLowPrice, swingHighPrice, direction }: FibonacciDrawing): Pick<FibonacciLevel, 'level' | 'price'> => ({
  level: GOLDEN_ZONE_END,
  price: fibonacciPriceAt({
    lowPrice: Math.min(swingLowPrice, swingHighPrice),
    highPrice: Math.max(swingLowPrice, swingHighPrice),
    direction,
  }, GOLDEN_ZONE_END),
});

export const renderFibonacci = (
  ctx: CanvasRenderingContext2D,
  drawing: FibonacciDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
  chartHeight: number,
  chartWidth: number,
  themeColors?: ChartThemeColors,
): void => {
  const resolvedLowIndex = resolveDrawingIndex(drawing.swingLowIndex, drawing.swingLowTime, mapper);
  const resolvedHighIndex = resolveDrawingIndex(drawing.swingHighIndex, drawing.swingHighTime, mapper);
  const lowX = mapper.indexToCenterX(resolvedLowIndex);
  const lowY = mapper.priceToY(drawing.swingLowPrice);
  const highX = mapper.indexToCenterX(resolvedHighIndex);
  const highY = mapper.priceToY(drawing.swingHighPrice);

  const isUpwardLeg = resolvedHighIndex > resolvedLowIndex;
  const fibStartX = isUpwardLeg ? lowX : highX;

  ctx.save();

  ctx.strokeStyle = isSelected ? DRAWING_COLORS.selected : (drawing.color ?? DRAWING_COLORS.fibonacci);
  ctx.lineWidth = SWING_LINE_WIDTH;
  ctx.setLineDash([...LINE_DASHES.FIBONACCI_SWING]);
  ctx.beginPath();
  ctx.moveTo(lowX, lowY);
  ctx.lineTo(highX, highY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = isSelected ? DRAWING_COLORS.selected : 'rgba(180, 180, 180, 0.9)';
  ctx.beginPath();
  ctx.arc(lowX, lowY, SWING_POINT_RADIUS, 0, FULL_CIRCLE);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(highX, highY, SWING_POINT_RADIUS, 0, FULL_CIRCLE);
  ctx.fill();

  const lines: Array<Pick<FibonacciLevel, 'level' | 'price'> & { label?: string }> = drawing.levels.length > 0
    ? [...drawing.levels, goldenZoneEndOf(drawing)]
    : [];

  for (const level of lines) {
    if (HIDDEN_LEVELS.has(level.level)) continue;
    const y = mapper.priceToY(level.price);
    if (y < 0 || y > chartHeight) continue;

    const isGolden = GOLDEN_LEVELS.has(level.level);
    const goldenColor = themeColors?.drawing?.fibGolden ?? INDICATOR_COLORS.FIBONACCI_GOLDEN;
    const keyLevelColor = themeColors?.drawing?.fibKeyLevel ?? INDICATOR_COLORS.FIBONACCI_KEY_LEVEL;

    const color = isGolden
      ? goldenColor
      : KEY_LEVELS.has(level.level)
        ? keyLevelColor
        : themeColors
          ? getFibLevelColor(level.level, themeColors.fibonacci, FIBONACCI_DEFAULT_COLOR)
          : `hsl(${level.level * 240}, 70%, 50%)`;

    ctx.strokeStyle = color;
    ctx.lineWidth = LINE_WIDTH;
    ctx.setLineDash([...LINE_DASHES.FIBONACCI]);
    ctx.beginPath();
    ctx.moveTo(fibStartX, y);
    ctx.lineTo(chartWidth, y);
    ctx.stroke();
    ctx.setLineDash([]);

    if (level.label === undefined) continue;
    const isBelowItsLine = level.level === GOLDEN_ZONE_START && drawing.direction === 'down';
    const labelY = isBelowItsLine ? y + LABEL_OFFSET_Y : y - LABEL_OFFSET_Y;

    ctx.fillStyle = color;
    ctx.font = CANVAS_FONTS.SMALL;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${level.label} (${formatChartPrice(level.price)})`, fibStartX + LABEL_OFFSET_X, labelY);
  }

  ctx.restore();
};
