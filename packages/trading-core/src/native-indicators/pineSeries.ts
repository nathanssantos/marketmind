import type { Kline } from '@marketmind/types';
import {
  candleColumnsOf, directionalMovesOf, medianPriceSeries, trueRangeFromFirstCandleSeries, trueRangeSeries, typicalPriceSeries,
  type CandleColumns,
} from './candleColumns';
import { gainsOf, lossesOf, rsiSeries, strengthSeries } from './rsi';
import {
  changeSeries, combineSeries, emaSeries, highestSeries, isMissing, lowestSeries, mapSeries, meanDeviationSeries, rmaSeries,
  smaSeries, standardDeviationSeries, valueAt, withNulls, wmaSeries, type NumberSeries,
} from './series';
import { dailyVwapSeries } from './vwap';

export type PineSeriesParams = Record<string, number>;
type PineFormula = (columns: CandleColumns, params: PineSeriesParams) => Record<string, NumberSeries>;

const CCI_SCALE = 0.015;

const sumSeries = (source: NumberSeries, period: number): NumberSeries => mapSeries(smaSeries(source, period), (mean) => mean * period);

const hullSeries = (source: NumberSeries, period: number): NumberSeries =>
  wmaSeries(
    combineSeries(wmaSeries(source, Math.floor(period / 2)), wmaSeries(source, period), (half, full) => 2 * half - full),
    Math.floor(Math.sqrt(period)),
  );

const onBalanceVolume = ({ close, volume }: CandleColumns): NumberSeries => {
  let total = 0;
  return mapSeries(close, (value, index) => {
    if (index > 0) total += Math.sign(value - valueAt(close, index - 1)) * valueAt(volume, index);
    return total;
  });
};

interface SarRules {
  start: number;
  increment: number;
  maximum: number;
}

interface SarState {
  sar: number;
  extreme: number;
  acceleration: number;
  rising: boolean;
}

const furthest = (rising: boolean, first: number, second: number): number => (rising ? Math.max(first, second) : Math.min(first, second));

const firstSarState = ({ high, low, close }: CandleColumns, acceleration: number): SarState => {
  const rising = valueAt(close, 1) > valueAt(close, 0);
  return { rising, acceleration, extreme: valueAt(rising ? high : low, 1), sar: valueAt(rising ? low : high, 0) };
};

const nextSarState = (state: SarState, { high, low }: CandleColumns, index: number, rules: SarRules): SarState => {
  const { rising, extreme } = state;
  const sar = state.sar + state.acceleration * (extreme - state.sar);
  const crossed = rising ? sar > valueAt(low, index) : sar < valueAt(high, index);
  if (crossed) {
    return {
      rising: !rising,
      acceleration: rules.start,
      extreme: valueAt(rising ? low : high, index),
      sar: furthest(rising, valueAt(rising ? high : low, index), extreme),
    };
  }
  const reached = furthest(rising, extreme, valueAt(rising ? high : low, index));
  const extended = index > 1 && reached !== extreme;
  return {
    rising,
    sar,
    extreme: extended ? reached : extreme,
    acceleration: extended ? Math.min(state.acceleration + rules.increment, rules.maximum) : state.acceleration,
  };
};

const outsideThePreviousTwoCandles = ({ sar, rising }: SarState, { high, low }: CandleColumns, index: number): number => {
  const edge = rising ? low : high;
  const previous = valueAt(edge, index - 1);
  const nearest = index > 1 ? furthest(!rising, previous, valueAt(edge, index - 2)) : previous;
  return furthest(!rising, sar, nearest);
};

const parabolicSar = (columns: CandleColumns, rules: SarRules): NumberSeries => {
  let state = firstSarState(columns, rules.start);
  return mapSeries(columns.close, (_, index) => {
    if (index === 0) return NaN;
    state = nextSarState(state, columns, index, rules);
    state = { ...state, sar: outsideThePreviousTwoCandles(state, columns, index) };
    return state.sar;
  });
};

const heldBand = (
  next: number,
  previous: number,
  { previousClose, tightens }: { previousClose: number; tightens: (candidate: number, current: number) => boolean },
): number => (isMissing(previous) || tightens(next, previous) || tightens(previous, previousClose) ? next : previous);

const isBelow = (candidate: number, current: number): boolean => candidate < current;
const isAbove = (candidate: number, current: number): boolean => candidate > current;

const supertrend = (columns: CandleColumns, period: number, multiplier: number): Record<string, NumberSeries> => {
  const ranges = rmaSeries(trueRangeFromFirstCandleSeries(columns), period);
  const middles = medianPriceSeries(columns);
  const direction = new Array<number>(columns.close.length).fill(NaN);
  let upper = NaN;
  let lower = NaN;
  let falling = true;
  const value = mapSeries(columns.close, (close, index) => {
    const range = valueAt(ranges, index);
    if (isMissing(range)) return NaN;
    const isFirst = isMissing(upper);
    const middle = valueAt(middles, index);
    const previousClose = valueAt(columns.close, index - 1);
    upper = heldBand(middle + multiplier * range, upper, { previousClose, tightens: isBelow });
    lower = heldBand(middle - multiplier * range, lower, { previousClose, tightens: isAbove });
    if (!isFirst) falling = falling ? close <= upper : close < lower;
    direction[index] = falling ? 1 : -1;
    return falling ? upper : lower;
  });
  return { value, direction };
};

const directionalMovement = (columns: CandleColumns, period: number): Record<string, NumberSeries> => {
  const moves = directionalMovesOf(columns);
  const ranges = rmaSeries(trueRangeSeries(columns), period);
  const share = (move: NumberSeries): NumberSeries => combineSeries(rmaSeries(move, period), ranges, (moved, range) => (100 * moved) / range);
  const plusDI = share(moves.up);
  const minusDI = share(moves.down);
  const spread = combineSeries(plusDI, minusDI, (plus, minus) => Math.abs(plus - minus) / (plus + minus === 0 ? 1 : plus + minus));
  return { plusDI, minusDI, adx: mapSeries(rmaSeries(spread, period), (value) => 100 * value) };
};

const single = (formula: (columns: CandleColumns, params: PineSeriesParams) => NumberSeries): PineFormula =>
  (columns, params) => ({ value: formula(columns, params) });

const FORMULAS = {
  sma: single(({ close }, { period = 20 }) => smaSeries(close, period)),
  ema: single(({ close }, { period = 20 }) => emaSeries(close, period)),
  wma: single(({ close }, { period = 20 }) => wmaSeries(close, period)),
  hma: single(({ close }, { period = 20 }) => hullSeries(close, period)),
  rsi: single(({ close }, { period = 14 }) => rsiSeries(close, period)),
  atr: single((columns, { period = 14 }) => rmaSeries(trueRangeFromFirstCandleSeries(columns), period)),
  cci: single((columns, { period = 14 }) => {
    const prices = typicalPriceSeries(columns);
    const means = smaSeries(prices, period);
    const deviations = meanDeviationSeries(prices, period);
    return mapSeries(prices, (price, index) => (price - valueAt(means, index)) / (CCI_SCALE * valueAt(deviations, index)) || 0);
  }),
  mfi: single((columns, { period = 14 }) => {
    const prices = typicalPriceSeries(columns);
    const changes = changeSeries(prices);
    const flow = (direction: 1 | -1): NumberSeries =>
      sumSeries(mapSeries(changes, (change, index) => (change * direction > 0 || isMissing(change) ? valueAt(prices, index) * valueAt(columns.volume, index) : 0)), period);
    return strengthSeries(flow(1), flow(-1));
  }),
  roc: single(({ close }, { period = 12 }) => mapSeries(changeSeries(close, period), (change, index) => (100 * change) / valueAt(close, index - period))),
  cmo: single(({ close }, { period = 14 }) => {
    const changes = changeSeries(close);
    return combineSeries(sumSeries(gainsOf(changes), period), sumSeries(lossesOf(changes), period), (gain, loss) => (100 * (gain - loss)) / (gain + loss));
  }),
  vwap: single(dailyVwapSeries),
  obv: single(onBalanceVolume),
  wpr: single(({ high, low, close }, { period = 14 }) => {
    const tops = highestSeries(high, period);
    const bottoms = lowestSeries(low, period);
    return mapSeries(close, (value, index) => (100 * (value - valueAt(tops, index))) / (valueAt(tops, index) - valueAt(bottoms, index)));
  }),
  tsi: single(({ close }, { shortPeriod = 13, longPeriod = 25 }) => {
    const changes = changeSeries(close);
    const smoothed = (source: NumberSeries): NumberSeries => emaSeries(emaSeries(source, longPeriod), shortPeriod);
    return combineSeries(smoothed(changes), smoothed(mapSeries(changes, Math.abs)), (momentum, strength) => momentum / strength);
  }),
  sar: single((columns, { start = 0.02, increment = 0.02, max = 0.2 }) => parabolicSar(columns, { start, increment, maximum: max })),
  highest: single(({ high }, { period = 20 }) => highestSeries(high, period)),
  lowest: single(({ low }, { period = 20 }) => lowestSeries(low, period)),
  bb: ({ close }, { period = 20, stdDev = 2 }) => {
    const middle = smaSeries(close, period);
    const deviations = standardDeviationSeries(close, period);
    return {
      middle,
      upper: combineSeries(middle, deviations, (mean, deviation) => mean + stdDev * deviation),
      lower: combineSeries(middle, deviations, (mean, deviation) => mean - stdDev * deviation),
    };
  },
  macd: ({ close }, { fastPeriod = 12, slowPeriod = 26, signalPeriod = 9 }) => {
    const line = combineSeries(emaSeries(close, fastPeriod), emaSeries(close, slowPeriod), (fast, slow) => fast - slow);
    const signal = emaSeries(line, signalPeriod);
    return { line, signal, histogram: combineSeries(line, signal, (value, average) => value - average) };
  },
  stoch: ({ high, low, close }, { period = 14, smoothK = 3, smoothD = 3 }) => {
    const tops = highestSeries(high, period);
    const bottoms = lowestSeries(low, period);
    const raw = mapSeries(close, (value, index) => (100 * (value - valueAt(bottoms, index))) / (valueAt(tops, index) - valueAt(bottoms, index)));
    const k = smaSeries(raw, smoothK);
    return { k, d: smaSeries(k, smoothD) };
  },
  kc: (columns, { period = 20, multiplier = 2 }) => {
    const ranges = emaSeries(trueRangeSeries(columns), period);
    const middle = combineSeries(emaSeries(columns.close, period), ranges, (mean, range) => (isMissing(range) ? NaN : mean));
    return {
      middle,
      upper: combineSeries(middle, ranges, (mean, range) => mean + multiplier * range),
      lower: combineSeries(middle, ranges, (mean, range) => mean - multiplier * range),
    };
  },
  supertrend: (columns, { period = 10, multiplier = 3 }) => supertrend(columns, period, multiplier),
  dmi: (columns, { period = 14 }) => directionalMovement(columns, period),
} satisfies Record<string, PineFormula>;

export type PineSeriesId = keyof typeof FORMULAS;

export const PINE_SERIES_IDS = Object.keys(FORMULAS) as PineSeriesId[];

export const computePineSeries = (scriptId: PineSeriesId, klines: Kline[], params: PineSeriesParams = {}): Record<string, (number | null)[]> => {
  const outputs = (FORMULAS[scriptId] as PineFormula)(candleColumnsOf(klines), params);
  return Object.fromEntries(
    Object.entries(outputs).map(([name, series]) => [name, withNulls(series)]),
  );
};
