import type { Kline } from '@marketmind/types';
import { getKlineClose, getKlineHigh, getKlineLow } from '@marketmind/types';

const DEFAULT_MIN_GAP_PERCENT = 0.5;

export interface PriceGap {
  index: number;
  type: 'up' | 'down';
  percentSize: number;
}

export interface GapDetectionResult {
  gaps: PriceGap[];
}

export const calculateGaps = (klines: Kline[], minGapPercent = DEFAULT_MIN_GAP_PERCENT): GapDetectionResult => ({
  gaps: klines.flatMap((kline, index): PriceGap[] => {
    const previous = klines[index - 1];
    if (!previous) return [];

    const percentOfPreviousClose = (size: number): number => (size / getKlineClose(previous)) * 100;
    const above = percentOfPreviousClose(getKlineLow(kline) - getKlineHigh(previous));
    const below = percentOfPreviousClose(getKlineLow(previous) - getKlineHigh(kline));
    if (above > 0 && above >= minGapPercent) return [{ index, type: 'up', percentSize: above }];
    if (below > 0 && below >= minGapPercent) return [{ index, type: 'down', percentSize: below }];
    return [];
  }),
});
