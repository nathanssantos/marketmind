import type { Kline } from '@marketmind/types';
import { getKlineVolume } from '@marketmind/types';

const DEFAULT_AVERAGE_PERIOD = 20;

export const calculateVolumeRatio = (klines: Kline[], currentIndex: number, period = DEFAULT_AVERAGE_PERIOD): number => {
  const current = klines[currentIndex];
  const previous = klines.slice(Math.max(0, currentIndex - period), Math.max(0, currentIndex));
  if (!current || previous.length === 0) return 0;

  const average = previous.reduce((sum, kline) => sum + getKlineVolume(kline), 0) / previous.length;
  return average === 0 ? 0 : getKlineVolume(current) / average;
};
