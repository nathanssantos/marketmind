import { TIME_MS } from '@marketmind/types';
import { typicalPriceSeries, type CandleColumns } from './candleColumns';
import { mapSeries, valueAt, type NumberSeries } from './series';

const WEEKDAY_OF_THE_UNIX_EPOCH = 4;
const DAYS_IN_A_WEEK = 7;

const dayOf = (openTime: number): number => Math.floor(openTime / TIME_MS.DAY);
const weekStartingOnSundayOf = (openTime: number): number =>
  Math.floor((dayOf(openTime) + WEEKDAY_OF_THE_UNIX_EPOCH) / DAYS_IN_A_WEEK);

const vwapSeries = (columns: CandleColumns, sessionOf: (openTime: number) => number): NumberSeries => {
  let session = NaN;
  let traded = 0;
  let volume = 0;
  return mapSeries(typicalPriceSeries(columns), (price, index) => {
    const currentSession = sessionOf(valueAt(columns.openTime, index));
    if (currentSession !== session) {
      session = currentSession;
      traded = 0;
      volume = 0;
    }
    traded += price * valueAt(columns.volume, index);
    volume += valueAt(columns.volume, index);
    return traded / volume;
  });
};

export const dailyVwapSeries = (columns: CandleColumns): NumberSeries => vwapSeries(columns, dayOf);

export const weeklyVwapSeries = (columns: CandleColumns): NumberSeries => vwapSeries(columns, weekStartingOnSundayOf);

export const orCloseWithoutVolume = (vwap: NumberSeries, { close }: CandleColumns): NumberSeries =>
  mapSeries(vwap, (value, index) => (Number.isNaN(value) ? valueAt(close, index) : value));
