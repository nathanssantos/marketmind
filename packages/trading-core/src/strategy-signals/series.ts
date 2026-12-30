import type { SignalCandle } from './types';

export const trueRangeAverage = (candles: SignalCandle[], period: number): number[] => {
  const result: number[] = [];
  let average = 0;
  candles.forEach((candle, index) => {
    const previous = candles[index - 1];
    const range = candle.high - candle.low;
    const trueRange = previous
      ? Math.max(range, Math.abs(candle.high - previous.close), Math.abs(candle.low - previous.close))
      : range;
    average = previous ? (average * (period - 1) + trueRange) / period : trueRange;
    result.push(average);
  });
  return result;
};

export const closeEma = (candles: SignalCandle[], period: number): number[] => {
  const smoothing = 2 / (period + 1);
  const result: number[] = [];
  let average = candles[0]?.close ?? 0;
  for (const candle of candles) {
    average += smoothing * (candle.close - average);
    result.push(average);
  }
  return result;
};

export const mirrorCandles = (candles: SignalCandle[]): SignalCandle[] =>
  candles.map(({ openTime, open, high, low, close }) => ({
    openTime,
    open: -open,
    high: -low,
    low: -high,
    close: -close,
  }));
