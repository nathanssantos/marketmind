import type { Kline } from '@marketmind/types';
import { readCandleColumns } from './candleColumns';
import { barsSinceHighestSeries, barsSinceLowestSeries, combineSeries, mapSeries, withNulls, type NumberSeries } from './series';

const DEFAULT_AROON_PERIOD = 25;

export interface AroonResult {
  aroonUp: (number | null)[];
  aroonDown: (number | null)[];
  oscillator: (number | null)[];
}

export const calculateAroon = (klines: Kline[], period: number = DEFAULT_AROON_PERIOD): AroonResult => {
  if (period <= 0) return { aroonUp: [], aroonDown: [], oscillator: [] };

  const { high, low } = readCandleColumns(klines);
  const freshness = (barsSinceExtreme: NumberSeries): NumberSeries =>
    mapSeries(barsSinceExtreme, (bars) => ((period - bars) / period) * 100);
  const up = freshness(barsSinceHighestSeries(high, period + 1));
  const down = freshness(barsSinceLowestSeries(low, period + 1));

  return {
    aroonUp: withNulls(up),
    aroonDown: withNulls(down),
    oscillator: withNulls(combineSeries(up, down, (rising, falling) => rising - falling)),
  };
};
