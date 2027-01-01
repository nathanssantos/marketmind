import type { ArmingLevel, StrategySignal } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { formatChartPrice } from '@renderer/utils/formatters';

const ARROW = { HEAD_WIDTH: 14, HEAD_HEIGHT: 9, STEM_WIDTH: 5, STEM_HEIGHT: 7, CANDLE_GAP: 5, STACK_GAP: 3 };
const ARROW_HEIGHT = ARROW.HEAD_HEIGHT + ARROW.STEM_HEIGHT;
const HIGHLIGHT = { PADDING: 4, RADIUS: 3, LINE_WIDTH: 2, FILL_ALPHA: 0.22, BAND_ALPHA: 0.12 };
const ENTRY_LINE_WIDTH = 1.5;
const LEVEL_LINE_WIDTH = 1;
const ARMING_LINE_WIDTH = 2;
const EXIT_DOT_RADIUS = 3;
const LEVEL_DASH = [3, 3];
const ARMING = { GAP: 6, LENGTH: 28 };
const LABEL = { FONT: '10px Inter, sans-serif', HEIGHT: 14, PADDING: 4 };

export interface StrategySignalDraw {
  signal: StrategySignal;
  x: number;
  y: number;
}

export interface StrategyMark {
  strategyIds: string[];
  left: number;
  right: number;
  top: number;
  bottom: number;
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
  marks: StrategyMark[];
  selectedId: string | null;
}

interface ArmingToRender {
  arming: readonly ArmingLevel[];
  marks: StrategyMark[];
  labelOf: (level: ArmingLevel, price: string) => string;
}

interface ArmingLabel extends Pick<ArmingLevel, 'direction'> {
  text: string;
  y: number;
  strategyIds: string[];
}

interface Label {
  text: string;
  x: number;
  centerY: number;
  color: string;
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

const labelWidth = (ctx: CanvasRenderingContext2D, text: string): number => ctx.measureText(text).width + LABEL.PADDING * 2;

const drawLabel = ({ ctx, colors }: RenderContext, { text, x, centerY, color }: Label): void => {
  ctx.fillStyle = colors.background;
  ctx.fillRect(x, centerY - LABEL.HEIGHT / 2, labelWidth(ctx, text), LABEL.HEIGHT);
  ctx.fillStyle = color;
  ctx.fillText(text, x + LABEL.PADDING, centerY);
};

interface SignalCandle {
  index: number;
  kline: Kline;
  chartHeight: number;
}

const highlightCandle = (
  { ctx, manager }: RenderContext,
  { index, kline, chartHeight }: SignalCandle,
  color: string,
): Omit<StrategyMark, 'strategyIds'> => {
  const width = manager.getViewport().klineWidth + HIGHLIGHT.PADDING;
  const left = manager.indexToCenterX(index) - width / 2;
  const highY = manager.priceToY(Number(kline.high));
  const lowY = manager.priceToY(Number(kline.low));
  const top = Math.min(highY, lowY) - HIGHLIGHT.PADDING;
  const bottom = Math.max(highY, lowY) + HIGHLIGHT.PADDING;
  ctx.fillStyle = color;
  ctx.globalAlpha = HIGHLIGHT.BAND_ALPHA;
  ctx.fillRect(left, 0, width, chartHeight);
  ctx.beginPath();
  ctx.roundRect(left, top, width, bottom - top, HIGHLIGHT.RADIUS);
  ctx.globalAlpha = HIGHLIGHT.FILL_ALPHA;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = HIGHLIGHT.LINE_WIDTH;
  ctx.stroke();
  return { left, right: left + width, top, bottom };
};

const drawTrade = ({ ctx, manager, colors }: RenderContext, signal: StrategySignal, fromX: number, toX: number): void => {
  const levels = [
    { price: signal.entryPrice, color: colors.axisLabel, dash: [], width: ENTRY_LINE_WIDTH },
    { price: signal.stopLoss, color: colors.bearish, dash: LEVEL_DASH, width: LEVEL_LINE_WIDTH },
    ...(signal.takeProfit === null
      ? []
      : [{ price: signal.takeProfit, color: colors.bullish, dash: LEVEL_DASH, width: LEVEL_LINE_WIDTH }]),
  ];
  for (const { price, color, dash, width } of levels) {
    const y = manager.priceToY(price);
    ctx.setLineDash(dash);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    strokeSegment(ctx, { fromX, fromY: y, toX, toY: y });
  }
  ctx.setLineDash([]);
  if (signal.exitPrice === null) return;

  ctx.fillStyle = (signal.resultR ?? 0) >= 0 ? colors.bullish : colors.bearish;
  ctx.beginPath();
  ctx.arc(toX, manager.priceToY(signal.exitPrice), EXIT_DOT_RADIUS, 0, Math.PI * 2);
  ctx.fill();
};

const prepareText = (ctx: CanvasRenderingContext2D): void => {
  ctx.font = LABEL.FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
};

const arrowOffset = (position: number): number =>
  HIGHLIGHT.PADDING + ARROW.CANDLE_GAP + position * (ARROW_HEIGHT + ARROW.STACK_GAP);

const drawSelectedTrade = (
  context: RenderContext,
  signal: StrategySignal,
  signalIndex: number,
  indexByOpenTime: ReadonlyMap<number, number>,
): void => {
  const { manager } = context;
  const halfCandle = manager.getViewport().klineWidth / 2;
  const exitIndex = signal.exitTime === null ? undefined : indexByOpenTime.get(signal.exitTime);
  const lastX = manager.indexToCenterX(exitIndex ?? manager.getKlines().length - 1);
  drawTrade(context, signal, manager.indexToCenterX(signalIndex + 1) - halfCandle, lastX + halfCandle);
};

const stackArrow = (context: RenderContext, signal: StrategySignal, { index, kline }: SignalCandle, mark: StrategyMark): StrategySignalDraw => {
  const { ctx, manager, colors } = context;
  const isLong = signal.direction === 'LONG';
  const towards = isLong === manager.isFlipped() ? -1 : 1;
  const x = manager.indexToCenterX(index);
  const candleY = manager.priceToY(Number(isLong ? kline.low : kline.high));
  const tipY = candleY + towards * arrowOffset(mark.strategyIds.length);
  const tailY = tipY + towards * ARROW_HEIGHT;

  ctx.fillStyle = isLong ? colors.bullish : colors.bearish;
  drawArrow(ctx, x, tipY, towards);
  mark.strategyIds.push(signal.strategyId);
  mark.top = Math.min(mark.top, tailY);
  mark.bottom = Math.max(mark.bottom, tailY);
  return { signal, x, y: (tipY + tailY) / 2 };
};

export const renderStrategySignals = (
  context: RenderContext,
  { signals, indexByOpenTime, draws, marks, selectedId }: SignalsToRender,
): void => {
  draws.length = 0;
  const { manager, colors } = context;
  const dimensions = manager.getDimensions();
  if (!dimensions) return;

  const { chartWidth, chartHeight } = dimensions;
  const klines = manager.getKlines();
  const markByCandle = new Map<string, StrategyMark>();

  for (const signal of signals) {
    const index = indexByOpenTime.get(signal.signalTime);
    const kline = index === undefined ? undefined : klines[index];
    if (index === undefined || !kline) continue;
    if (signal.id === selectedId) drawSelectedTrade(context, signal, index, indexByOpenTime);

    const signalX = manager.indexToCenterX(index);
    if (signalX < 0 || signalX > chartWidth) continue;

    const candle: SignalCandle = { index, kline, chartHeight };
    const candleKey = `${index}:${signal.direction}`;
    let mark = markByCandle.get(candleKey);
    if (!mark) {
      const color = signal.direction === 'LONG' ? colors.bullish : colors.bearish;
      mark = { ...highlightCandle(context, candle, color), strategyIds: [] };
      markByCandle.set(candleKey, mark);
      marks.push(mark);
    }
    draws.push(stackArrow(context, signal, candle, mark));
  }
};

const labelsOf = (manager: CanvasManager, { arming, labelOf }: ArmingToRender): ArmingLabel[] => {
  const byText = new Map<string, ArmingLabel>();
  for (const level of arming) {
    const text = labelOf(level, formatChartPrice(level.closePrice));
    const same = byText.get(text);
    if (same) same.strategyIds.push(level.strategyId);
    else byText.set(text, { text, direction: level.direction, y: manager.priceToY(level.closePrice), strategyIds: [level.strategyId] });
  }
  return [...byText.values()];
};

export const renderArmingLevels = (
  context: RenderContext,
  toRender: ArmingToRender,
): void => {
  const { ctx, manager, colors } = context;
  const dimensions = manager.getDimensions();
  if (!dimensions) return;

  const afterLastCandle =
    manager.indexToCenterX(manager.getKlines().length - 1) + manager.getViewport().klineWidth / 2 + ARMING.GAP;
  if (afterLastCandle > dimensions.chartWidth + manager.getViewport().klineWidth + ARMING.GAP) return;

  const visible = labelsOf(manager, toRender)
    .filter(({ y }) => y >= 0 && y <= dimensions.chartHeight)
    .sort((a, b) => b.y - a.y);

  prepareText(ctx);
  ctx.setLineDash([]);
  ctx.lineWidth = ARMING_LINE_WIDTH;
  let previousLabelY = Number.POSITIVE_INFINITY;

  for (const { text, direction, y, strategyIds } of visible) {
    const color = direction === 'LONG' ? colors.bullish : colors.bearish;
    const strokeX = Math.min(afterLastCandle, dimensions.chartWidth - ARMING.LENGTH - labelWidth(ctx, text));
    ctx.strokeStyle = color;
    strokeSegment(ctx, { fromX: strokeX, fromY: y, toX: strokeX + ARMING.LENGTH, toY: y });

    const centerY = Math.min(y, previousLabelY - LABEL.HEIGHT);
    previousLabelY = centerY;
    drawLabel(context, { text, x: strokeX + ARMING.LENGTH, centerY, color });
    toRender.marks.push({
      strategyIds,
      left: strokeX,
      right: strokeX + ARMING.LENGTH + labelWidth(ctx, text),
      top: centerY - LABEL.HEIGHT / 2,
      bottom: Math.max(centerY + LABEL.HEIGHT / 2, y),
    });
  }
};

export const findMarkAt = (marks: readonly StrategyMark[], x: number, y: number): StrategyMark | null =>
  marks.find(({ left, right, top, bottom }) => x >= left && x <= right && y >= top && y <= bottom) ?? null;
