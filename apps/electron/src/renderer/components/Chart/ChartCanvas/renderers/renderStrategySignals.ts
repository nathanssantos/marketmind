import type { ArmingLevel, StrategySignal } from '@marketmind/trading-core';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { formatChartPrice } from '@renderer/utils/formatters';

const ARROW = { HEAD_WIDTH: 10, HEAD_HEIGHT: 7, STEM_WIDTH: 3, STEM_HEIGHT: 6, CANDLE_GAP: 6, STACK_GAP: 3 };
const ARROW_HEIGHT = ARROW.HEAD_HEIGHT + ARROW.STEM_HEIGHT;
const TRADE_LINE_WIDTH = 1.5;
const LEVEL_LINE_WIDTH = 1;
const LEVEL_ALPHA = 0.55;
const EXIT_DOT_RADIUS = 3;
const LEVEL_DASH = [3, 3];
const ARMING_DASH = [8, 4];
const LABEL = { FONT: '10px Inter, sans-serif', HEIGHT: 14, LEFT: 8, PADDING: 4, LINE_GAP: 2 };

export interface StrategySignalDraw {
  signal: StrategySignal;
  x: number;
  y: number;
}

interface RenderContext {
  ctx: CanvasRenderingContext2D;
  manager: CanvasManager;
  colors: ChartThemeColors;
}

interface SignalsToRender {
  signals: readonly StrategySignal[];
  indexByOpenTime: ReadonlyMap<number, number>;
  draws: StrategySignalDraw[];
}

interface ArmingToRender {
  arming: readonly ArmingLevel[];
  labelOf: (level: ArmingLevel, price: string) => string;
}

interface Segment {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

const strokeSegment = (ctx: CanvasRenderingContext2D, { fromX, fromY, toX, toY }: Segment): void => {
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  ctx.stroke();
};

const drawArrow = (ctx: CanvasRenderingContext2D, x: number, tipY: number, towards: 1 | -1): void => {
  const headY = tipY + towards * ARROW.HEAD_HEIGHT;
  const endY = tipY + towards * ARROW_HEIGHT;
  ctx.beginPath();
  ctx.moveTo(x, tipY);
  ctx.lineTo(x + ARROW.HEAD_WIDTH / 2, headY);
  ctx.lineTo(x + ARROW.STEM_WIDTH / 2, headY);
  ctx.lineTo(x + ARROW.STEM_WIDTH / 2, endY);
  ctx.lineTo(x - ARROW.STEM_WIDTH / 2, endY);
  ctx.lineTo(x - ARROW.STEM_WIDTH / 2, headY);
  ctx.lineTo(x - ARROW.HEAD_WIDTH / 2, headY);
  ctx.closePath();
  ctx.fill();
};

const drawTrade = ({ ctx, manager, colors }: RenderContext, signal: StrategySignal, fromX: number, toX: number): void => {
  const levels = [
    { price: signal.stopLoss, color: colors.bearish },
    ...(signal.takeProfit === null ? [] : [{ price: signal.takeProfit, color: colors.bullish }]),
  ];
  ctx.lineWidth = LEVEL_LINE_WIDTH;
  ctx.globalAlpha = LEVEL_ALPHA;
  ctx.setLineDash(LEVEL_DASH);
  for (const { price, color } of levels) {
    const y = manager.priceToY(price);
    ctx.strokeStyle = color;
    strokeSegment(ctx, { fromX, fromY: y, toX, toY: y });
  }
  ctx.globalAlpha = 1;

  const entryY = manager.priceToY(signal.entryPrice);
  const exitY = signal.exitPrice === null ? entryY : manager.priceToY(signal.exitPrice);
  const resultColor = (signal.resultR ?? 0) >= 0 ? colors.bullish : colors.bearish;
  const color = signal.resultR === null ? colors.axisLabel : resultColor;
  ctx.setLineDash([]);
  ctx.lineWidth = TRADE_LINE_WIDTH;
  ctx.strokeStyle = color;
  strokeSegment(ctx, { fromX, fromY: entryY, toX, toY: exitY });
  if (signal.exitPrice === null) return;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(toX, exitY, EXIT_DOT_RADIUS, 0, Math.PI * 2);
  ctx.fill();
};

export const renderStrategySignals = (
  context: RenderContext,
  { signals, indexByOpenTime, draws }: SignalsToRender,
): void => {
  draws.length = 0;
  const { ctx, manager, colors } = context;
  const dimensions = manager.getDimensions();
  if (!dimensions) return;

  const klines = manager.getKlines();
  const arrowsByCandle = new Map<string, number>();

  for (const signal of signals) {
    const signalIndex = indexByOpenTime.get(signal.signalTime);
    const kline = signalIndex === undefined ? undefined : klines[signalIndex];
    if (signalIndex === undefined || !kline) continue;

    const signalX = manager.indexToCenterX(signalIndex);
    const entryX = manager.indexToCenterX(signalIndex + 1);
    const exitIndex = signal.exitTime === null ? klines.length - 1 : indexByOpenTime.get(signal.exitTime);
    const exitX = manager.indexToCenterX(exitIndex ?? klines.length - 1);
    if (Math.max(exitX, entryX) < 0 || signalX > dimensions.chartWidth) continue;

    drawTrade(context, signal, entryX, exitX);

    const isLong = signal.direction === 'LONG';
    const candleKey = `${signalIndex}:${signal.direction}`;
    const stacked = arrowsByCandle.get(candleKey) ?? 0;
    arrowsByCandle.set(candleKey, stacked + 1);
    const towards = isLong === manager.isFlipped() ? -1 : 1;
    const candleY = manager.priceToY(Number(isLong ? kline.low : kline.high));
    const tipY = candleY + towards * (ARROW.CANDLE_GAP + stacked * (ARROW_HEIGHT + ARROW.STACK_GAP));
    ctx.fillStyle = isLong ? colors.bullish : colors.bearish;
    drawArrow(ctx, signalX, tipY, towards);
    draws.push({ signal, x: signalX, y: tipY + (towards * ARROW_HEIGHT) / 2 });
  }
};

export const renderArmingLevels = (
  { ctx, manager, colors }: RenderContext,
  { arming, labelOf }: ArmingToRender,
): void => {
  const dimensions = manager.getDimensions();
  if (!dimensions) return;

  const visible = arming
    .map((level) => ({ level, y: manager.priceToY(level.closePrice) }))
    .filter(({ y }) => y >= 0 && y <= dimensions.chartHeight)
    .sort((a, b) => b.y - a.y);

  ctx.font = LABEL.FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = LEVEL_LINE_WIDTH;
  let previousLabelY = Number.POSITIVE_INFINITY;

  for (const { level, y } of visible) {
    const color = level.direction === 'LONG' ? colors.bullish : colors.bearish;
    ctx.strokeStyle = color;
    ctx.setLineDash(ARMING_DASH);
    strokeSegment(ctx, { fromX: 0, fromY: y, toX: dimensions.chartWidth, toY: y });

    const text = labelOf(level, formatChartPrice(level.closePrice));
    const labelY = Math.min(y - LABEL.LINE_GAP, previousLabelY) - LABEL.HEIGHT;
    previousLabelY = labelY;
    ctx.fillStyle = colors.background;
    ctx.fillRect(LABEL.LEFT, labelY, ctx.measureText(text).width + LABEL.PADDING * 2, LABEL.HEIGHT);
    ctx.fillStyle = color;
    ctx.fillText(text, LABEL.LEFT + LABEL.PADDING, labelY + LABEL.HEIGHT / 2);
  }
  ctx.setLineDash([]);
};
