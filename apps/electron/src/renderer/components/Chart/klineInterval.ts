import type { Kline } from '@marketmind/types';

export const averageKlineIntervalMs = (klines: Kline[]): number | null => {
  const firstKline = klines[0];
  const lastKline = klines.at(-1);
  if (!firstKline || !lastKline || klines.length < 2) return null;
  return (lastKline.openTime - firstKline.openTime) / (klines.length - 1);
};
