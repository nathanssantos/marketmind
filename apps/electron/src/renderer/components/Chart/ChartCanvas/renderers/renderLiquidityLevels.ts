import { calculateLiquidityLevels, candleColumnsOf, type LiquidityLevel } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { CHART_CONFIG, INDICATOR_COLORS } from '@shared/constants';
import { dashPattern } from '../../dashPattern';
import { saveAndClipToPriceArea } from './priceArea';
import type { GenericRenderer } from './types';

const MAX_RENDERED_LEVELS = 10;
const LINE_WIDTH_PER_TOUCH = 0.5;
const LEVEL_DASH = dashPattern({ dash: 8, gap: 4 });
const LABEL = { FONT: '9px monospace', GAP: 4, PADDING_LEFT: 4, PADDING_RIGHT: 2, HEIGHT: 16 };

const levelsByKlines = new WeakMap<Kline[], LiquidityLevel[]>();

const topLevelsOf = (klines: Kline[]): LiquidityLevel[] => {
  const known = levelsByKlines.get(klines);
  if (known) return known;
  const { high, low, close } = candleColumnsOf(klines);
  const levels = calculateLiquidityLevels(high, low, close).slice(0, MAX_RENDERED_LEVELS);
  levelsByKlines.set(klines, levels);
  return levels;
};

const drawLevel = (
  ctx: CanvasRenderingContext2D,
  { type, touches }: LiquidityLevel,
  colors: ChartThemeColors['liquidityLevels'],
  y: number,
  lineEndX: number,
): void => {
  const isResistance = type === 'resistance';
  const color = isResistance
    ? (colors?.resistance ?? INDICATOR_COLORS.LIQUIDITY_RESISTANCE)
    : (colors?.support ?? INDICATOR_COLORS.LIQUIDITY_SUPPORT);
  const labelBackground = isResistance
    ? (colors?.resistanceBg ?? INDICATOR_COLORS.LIQUIDITY_RESISTANCE_BG)
    : (colors?.supportBg ?? INDICATOR_COLORS.LIQUIDITY_SUPPORT_BG);

  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, touches * LINE_WIDTH_PER_TOUCH);
  ctx.setLineDash(LEVEL_DASH);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(lineEndX, y);
  ctx.stroke();
  ctx.setLineDash([]);

  const label = `${type.charAt(0).toUpperCase()} (${touches})`;
  ctx.font = LABEL.FONT;
  const labelEndX = lineEndX - LABEL.GAP;
  const textWidth = ctx.measureText(label).width;
  const backgroundWidth = textWidth + LABEL.PADDING_LEFT + LABEL.PADDING_RIGHT;
  ctx.fillStyle = labelBackground;
  ctx.fillRect(labelEndX - textWidth - LABEL.PADDING_LEFT, y - LABEL.HEIGHT / 2, backgroundWidth, LABEL.HEIGHT);

  ctx.fillStyle = color;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, labelEndX, y);
};

export const renderLiquidityLevels: GenericRenderer = ({ manager, colors }) => {
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  if (!canvasCtx || !dimensions) return;

  const levels = topLevelsOf(manager.getKlines());
  if (levels.length === 0) return;

  const lineEndX = dimensions.chartWidth - CHART_CONFIG.CHART_RIGHT_MARGIN;
  saveAndClipToPriceArea(canvasCtx, dimensions);
  for (const level of levels) {
    const y = manager.priceToY(level.price);
    if (y >= 0 && y <= dimensions.chartHeight) drawLevel(canvasCtx, level, colors.liquidityLevels, y, lineEndX);
  }
  canvasCtx.restore();
};
