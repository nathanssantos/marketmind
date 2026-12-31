import type { Kline } from '@marketmind/types';
import type { PatternHit } from '@marketmind/trading-core';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

const GLYPH_SIZE = 8;
const GLYPH_GAP = 4;
const GLYPH_OFFSET = 12;
const NEUTRAL_OFFSET = 6;
const CIRCLE_LINE_WIDTH = 1.5;

const colorForSentiment = (sentiment: PatternHit['sentiment'], colors: ChartThemeColors): string => {
  if (sentiment === 'bullish') return colors.bullish;
  if (sentiment === 'bearish') return colors.bearish;
  return colors.axisLabel;
};

interface Triangle {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  pointing: 'up' | 'down';
  size: number;
  color: string;
}

const drawTriangle = ({ ctx, x, y, pointing, size, color }: Triangle): void => {
  ctx.fillStyle = color;
  ctx.beginPath();
  if (pointing === 'up') {
    ctx.moveTo(x, y - size / 2);
    ctx.lineTo(x - size / 2, y + size / 2);
    ctx.lineTo(x + size / 2, y + size / 2);
  } else {
    ctx.moveTo(x, y + size / 2);
    ctx.lineTo(x - size / 2, y - size / 2);
    ctx.lineTo(x + size / 2, y - size / 2);
  }
  ctx.closePath();
  ctx.fill();
};

const drawCircle = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
): void => {
  ctx.strokeStyle = color;
  ctx.lineWidth = CIRCLE_LINE_WIDTH;
  ctx.beginPath();
  ctx.arc(x, y, size / 2, 0, Math.PI * 2);
  ctx.stroke();
};

export interface PatternHitDraw {
  hit: PatternHit;
  x: number;
  y: number;
}

const groupByCandle = (hits: readonly PatternHit[]): Map<number, PatternHit[]> => {
  const byIndex = new Map<number, PatternHit[]>();
  for (const hit of hits) {
    const group = byIndex.get(hit.index);
    if (group) group.push(hit);
    else byIndex.set(hit.index, [hit]);
  }
  return byIndex;
};

const countSameSentimentBefore = (group: PatternHit[], position: number): number => {
  const sentiment = group[position]?.sentiment;
  let count = 0;
  for (let index = 0; index < position; index++) {
    if (group[index]?.sentiment === sentiment) count += 1;
  }
  return count;
};

interface GlyphPlacement {
  sentiment: PatternHit['sentiment'];
  highY: number;
  lowY: number;
  isFlipped: boolean;
  stackOffset: number;
}

const glyphYOf = ({ sentiment, highY, lowY, isFlipped, stackOffset }: GlyphPlacement): number => {
  if (sentiment === 'neutral') return (isFlipped ? lowY : highY) - NEUTRAL_OFFSET - stackOffset;
  const candleEdgeY = sentiment === 'bullish' ? lowY : highY;
  const isBelowCandle = (sentiment === 'bullish') !== isFlipped;
  return isBelowCandle ? candleEdgeY + GLYPH_OFFSET + stackOffset : candleEdgeY - GLYPH_OFFSET - stackOffset;
};

interface Glyph {
  ctx: CanvasRenderingContext2D;
  sentiment: PatternHit['sentiment'];
  x: number;
  y: number;
  isFlipped: boolean;
  color: string;
}

const drawGlyph = ({ ctx, sentiment, x, y, isFlipped, color }: Glyph): void => {
  if (sentiment === 'neutral') drawCircle(ctx, x, y, GLYPH_SIZE, color);
  else drawTriangle({ ctx, x, y, pointing: (sentiment === 'bullish') === isFlipped ? 'down' : 'up', size: GLYPH_SIZE, color });
};

interface CandlePatternsToRender {
  ctx: CanvasRenderingContext2D;
  manager: CanvasManager;
  klines: readonly Kline[];
  hits: readonly PatternHit[];
  colors: ChartThemeColors;
  draws?: PatternHitDraw[];
}

export const renderCandlePatterns = ({ ctx, manager, klines, hits, colors, draws }: CandlePatternsToRender): void => {
  if (draws) draws.length = 0;
  const dimensions = manager.getDimensions();
  if (hits.length === 0 || !dimensions) return;

  const isFlipped = manager.isFlipped();
  for (const [index, group] of groupByCandle(hits)) {
    const kline = klines[index];
    const x = manager.indexToCenterX(index);
    if (!kline || x < 0 || x > dimensions.chartWidth) continue;

    const highY = manager.priceToY(Number(kline.high));
    const lowY = manager.priceToY(Number(kline.low));
    for (let position = 0; position < group.length; position++) {
      const hit = group[position];
      if (!hit) continue;
      const stackOffset = countSameSentimentBefore(group, position) * (GLYPH_SIZE + GLYPH_GAP);
      const y = glyphYOf({ sentiment: hit.sentiment, highY, lowY, isFlipped, stackOffset });
      drawGlyph({ ctx, sentiment: hit.sentiment, x, y, isFlipped, color: colorForSentiment(hit.sentiment, colors) });
      draws?.push({ hit, x, y });
    }
  }
};

export const findPatternHitAtPosition = <TDraw extends { x: number; y: number }>(
  draws: readonly TDraw[],
  x: number,
  y: number,
  tolerance = 10,
): TDraw | null => {
  for (let index = draws.length - 1; index >= 0; index--) {
    const draw = draws[index];
    if (draw && (draw.x - x) ** 2 + (draw.y - y) ** 2 <= tolerance ** 2) return draw;
  }
  return null;
};
