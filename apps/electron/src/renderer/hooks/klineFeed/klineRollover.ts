import { alignToIntervalStart, countOpenTimesBetween, getNextOpenTime, getPreviousOpenTime, type Kline, type TimeInterval } from '@marketmind/types';
import { KLINE_ROLLOVER_GRACE_MS, KLINE_ROLLOVER_MAX_SYNTHETIC_BARS } from '../../constants/defaults';

const placeholderAfter = (previous: Kline, openTime: number, interval: TimeInterval): Kline => ({
  openTime,
  closeTime: getNextOpenTime(openTime, interval) - 1,
  open: previous.close,
  high: previous.close,
  low: previous.close,
  close: previous.close,
  volume: '0',
  quoteVolume: '0',
  trades: 0,
  takerBuyBaseVolume: '0',
  takerBuyQuoteVolume: '0',
});

export const countOverdueKlines = (last: Kline, interval: TimeInterval, now: number): number => {
  const expectedOpenTime = alignToIntervalStart(now, interval);
  const isOverdue = last.openTime < expectedOpenTime && now - expectedOpenTime >= KLINE_ROLLOVER_GRACE_MS;
  return isOverdue ? countOpenTimesBetween(last.openTime, expectedOpenTime, interval) : 0;
};

export const placeholdersUpToNow = (last: Kline, interval: TimeInterval, now: number): Kline[] => {
  const openTimes: number[] = [];
  let openTime = alignToIntervalStart(now, interval);
  while (openTime > last.openTime && openTimes.length < KLINE_ROLLOVER_MAX_SYNTHETIC_BARS) {
    openTimes.unshift(openTime);
    openTime = getPreviousOpenTime(openTime, interval);
  }

  const placeholders: Kline[] = [];
  for (const missingOpenTime of openTimes) placeholders.push(placeholderAfter(placeholders.at(-1) ?? last, missingOpenTime, interval));
  return placeholders;
};
