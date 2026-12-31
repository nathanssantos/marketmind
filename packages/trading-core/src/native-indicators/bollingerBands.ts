import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';

const DEFAULT_PERIOD = 20;
const DEFAULT_DEVIATIONS = 2;

export interface BollingerBands {
  upper: number;
  middle: number;
  lower: number;
}

const bandsOf = (closes: number[], deviations: number): BollingerBands => {
  const middle = closes.reduce((sum, close) => sum + close, 0) / closes.length;
  const variance = closes.reduce((sum, close) => sum + (close - middle) ** 2, 0) / closes.length;
  const width = deviations * Math.sqrt(variance);
  return { upper: middle + width, middle, lower: middle - width };
};

export const calculateBollingerBands = (
  klines: Kline[],
  period = DEFAULT_PERIOD,
  deviations = DEFAULT_DEVIATIONS,
): BollingerBands | null => (klines.length < period ? null : bandsOf(klines.slice(-period).map(getKlineClose), deviations));

export const calculateBollingerBandsArray = (
  klines: Kline[],
  period = DEFAULT_PERIOD,
  deviations = DEFAULT_DEVIATIONS,
): (BollingerBands | null)[] => {
  const closes = klines.map(getKlineClose);
  return closes.map((_, index) => (index < period - 1 ? null : bandsOf(closes.slice(index - period + 1, index + 1), deviations)));
};
