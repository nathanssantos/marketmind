import type { Kline } from '@marketmind/types';

const MIN_RETURNS_FOR_CORRELATION = 5;
const CORRELATION_PERIOD = 30;

const mean = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

const correlate = (left: number[], right: number[]): number | null => {
  const count = Math.min(left.length, right.length);
  if (count < MIN_RETURNS_FOR_CORRELATION) return null;

  const x = left.slice(-count);
  const y = right.slice(-count);
  const meanX = mean(x);
  const meanY = mean(y);

  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (const [index, xValue] of x.entries()) {
    const deviationX = xValue - meanX;
    const deviationY = (y[index] ?? 0) - meanY;
    covariance += deviationX * deviationY;
    varianceX += deviationX * deviationX;
    varianceY += deviationY * deviationY;
  }

  const denominator = Math.sqrt(varianceX * varianceY);
  return denominator === 0 ? null : covariance / denominator;
};

const closeReturns = (klines: Kline[], period: number): number[] => {
  const closes = klines.slice(-period - 1).map((kline) => parseFloat(kline.close));
  return closes.slice(1).flatMap((close, index) => {
    const previous = closes[index] ?? 0;
    return previous === 0 ? [] : [(close - previous) / previous];
  });
};

export const calculateReturnsCorrelation = (klines: Kline[], referenceKlines: Kline[], period = CORRELATION_PERIOD): number | null =>
  correlate(closeReturns(klines, period), closeReturns(referenceKlines, period));
