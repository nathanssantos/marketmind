import { getKlineClose, getKlineOpen, type FilterResults, type Kline, type PositionSide } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

export type TrendFilterResult = NonNullable<FilterResults['trend']>;

export const TREND_FILTER = {
  EMA_PERIOD: 21,
} as const;

const withoutData = (missing: string, price: number | null): TrendFilterResult => ({
  isAllowed: false,
  ema21: null,
  price,
  isBullish: false,
  isBearish: false,
  reason: `No data: ${missing}`,
});

export const checkTrendCondition = async (
  klines: Kline[],
  direction: PositionSide,
  emaPeriod: number = TREND_FILTER.EMA_PERIOD,
): Promise<TrendFilterResult> => {
  const signal = klines.at(-1);
  if (!signal) return withoutData('insufficient klines for trend filter', null);

  const price = getKlineClose(signal);
  const ema21 = latestValueOf(await latestIndicators.compute('ema', klines, { period: emaPeriod }));
  if (ema21 === null) return withoutData('EMA calculation returned null', price);

  const openPrice = getKlineOpen(signal);
  const isBullish = openPrice > ema21 && price > ema21;
  const isBearish = openPrice < ema21 && price < ema21;
  const isAllowed = direction === 'LONG' ? isBullish : isBearish;
  const side = direction === 'LONG' ? 'above' : 'below';
  const average = `${side} EMA${emaPeriod} (${ema21.toFixed(2)})`;

  return {
    isAllowed,
    ema21,
    price,
    isBullish,
    isBearish,
    reason: isAllowed
      ? `${direction} allowed: signal candle opened (${openPrice.toFixed(2)}) and closed (${price.toFixed(2)}) ${average} - breakout confirmed`
      : `${direction} blocked: signal candle did not open and close entirely ${average} - no confirmed breakout`,
  };
};
