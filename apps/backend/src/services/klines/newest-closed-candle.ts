import { alignToIntervalStart, getPreviousOpenTime, type TimeInterval } from '@marketmind/types';
import { binanceNow } from '../binance/binance-time-sync';

export const newestClosedOpenTimeOf = (interval: TimeInterval): number =>
  getPreviousOpenTime(alignToIntervalStart(binanceNow(), interval), interval);
