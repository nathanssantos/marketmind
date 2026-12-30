import { TIME_MS, type Kline } from '@marketmind/types';
import { candleColumnsOf, type CandleColumns } from './candleColumns';
import {
  changeSeries, combineSeries, emaSeries, highestSeries, lowestSeries, mapSeries, meanDeviationSeries,
  rmaSeries, smaSeries, standardDeviationSeries, wmaSeries, type NumberSeries,
} from './series';

export type PineSeriesParams = Record<string, number>;
type PineFormula = (columns: CandleColumns, params: PineSeriesParams) => Record<string, NumberSeries>;

const CCI_SCALE = 0.015;

const typicalPrice = ({ high, low, close }: CandleColumns): NumberSeries =>
  mapSeries(close, (value, index) => (high[index]! + low[index]! + value) / 3);

const trueRange = ({ high, low, close }: CandleColumns, first: 'HIGH_LOW' | 'MISSING'): NumberSeries =>
  mapSeries(close, (_, index) => {
    const range = high[index]! - low[index]!;
    if (index === 0) return first === 'HIGH_LOW' ? range : NaN;
    const previousClose = close[index - 1]!;
    return Math.max(range, Math.abs(high[index]! - previousClose), Math.abs(low[index]! - previousClose));
  });

const gainsOf = (changes: NumberSeries): NumberSeries => mapSeries(changes, (change) => Math.max(change, 0));
const lossesOf = (changes: NumberSeries): NumberSeries => mapSeries(changes, (change) => Math.max(-change, 0));

const strengthOf = (gains: NumberSeries, losses: NumberSeries): NumberSeries =>
  combineSeries(gains, losses, (gain, loss) => {
    if (loss === 0) return 100;
    return gain === 0 ? 0 : 100 - 100 / (1 + gain / loss);
  });

const sumSeries = (source: NumberSeries, period: number): NumberSeries => mapSeries(smaSeries(source, period), (mean) => mean * period);

const hullSeries = (source: NumberSeries, period: number): NumberSeries =>
  wmaSeries(
    combineSeries(wmaSeries(source, Math.floor(period / 2)), wmaSeries(source, period), (half, full) => 2 * half - full),
    Math.floor(Math.sqrt(period)),
  );

const dailyVwap = (columns: CandleColumns): NumberSeries => {
  const prices = typicalPrice(columns);
  let day = NaN;
  let traded = 0;
  let volume = 0;
  return mapSeries(prices, (price, index) => {
    const currentDay = Math.floor(columns.openTime[index]! / TIME_MS.DAY);
    if (currentDay !== day) {
      day = currentDay;
      traded = 0;
      volume = 0;
    }
    traded += price * columns.volume[index]!;
    volume += columns.volume[index]!;
    return traded / volume;
  });
};

const onBalanceVolume = ({ close, volume }: CandleColumns): NumberSeries => {
  let total = 0;
  return mapSeries(close, (value, index) => {
    if (index > 0) total += Math.sign(value - close[index - 1]!) * volume[index]!;
    return total;
  });
};

const parabolicSar = ({ high, low, close }: CandleColumns, start: number, increment: number, maximum: number): NumberSeries => {
  let sar = NaN;
  let extreme = NaN;
  let acceleration = start;
  let rising = false;
  return mapSeries(close, (value, index) => {
    if (index === 0) return NaN;
    let turned = false;
    if (index === 1) {
      rising = value > close[0]!;
      extreme = rising ? high[1]! : low[1]!;
      sar = rising ? low[0]! : high[0]!;
      acceleration = start;
      turned = true;
    }
    sar += acceleration * (extreme - sar);
    if (rising ? sar > low[index]! : sar < high[index]!) {
      turned = true;
      sar = rising ? Math.max(high[index]!, extreme) : Math.min(low[index]!, extreme);
      extreme = rising ? low[index]! : high[index]!;
      rising = !rising;
      acceleration = start;
    }
    if (!turned && (rising ? high[index]! > extreme : low[index]! < extreme)) {
      extreme = rising ? high[index]! : low[index]!;
      acceleration = Math.min(acceleration + increment, maximum);
    }
    const previousBars = index > 1 ? [index - 1, index - 2] : [index - 1];
    sar = rising
      ? Math.min(sar, ...previousBars.map((bar) => low[bar]!))
      : Math.max(sar, ...previousBars.map((bar) => high[bar]!));
    return sar;
  });
};

const supertrend = (columns: CandleColumns, period: number, multiplier: number): Record<string, NumberSeries> => {
  const ranges = rmaSeries(trueRange(columns, 'HIGH_LOW'), period);
  const direction = new Array<number>(columns.close.length).fill(NaN);
  let upper = NaN;
  let lower = NaN;
  let falling = true;
  const value = mapSeries(columns.close, (close, index) => {
    const range = ranges[index]!;
    if (Number.isNaN(range)) return NaN;
    const isFirst = Number.isNaN(upper);
    const middle = (columns.high[index]! + columns.low[index]!) / 2;
    const previousClose = columns.close[index - 1]!;
    const nextUpper = middle + multiplier * range;
    const nextLower = middle - multiplier * range;
    const previousUpper = upper;
    const previousLower = lower;
    upper = isFirst || nextUpper < previousUpper || previousClose > previousUpper ? nextUpper : previousUpper;
    lower = isFirst || nextLower > previousLower || previousClose < previousLower ? nextLower : previousLower;
    if (!isFirst) falling = falling ? close <= upper : close < lower;
    direction[index] = falling ? 1 : -1;
    return falling ? upper : lower;
  });
  return { value, direction };
};

const directionalMovement = (columns: CandleColumns, period: number): Record<string, NumberSeries> => {
  const ups = changeSeries(columns.high);
  const downs = mapSeries(changeSeries(columns.low), (change) => -change);
  const plusMoves = combineSeries(ups, downs, (up, down) => (Number.isNaN(up) ? NaN : up > down && up > 0 ? up : 0));
  const minusMoves = combineSeries(ups, downs, (up, down) => (Number.isNaN(up) ? NaN : down > up && down > 0 ? down : 0));
  const ranges = rmaSeries(trueRange(columns, 'MISSING'), period);
  const share = (moves: NumberSeries): NumberSeries => combineSeries(rmaSeries(moves, period), ranges, (move, range) => (100 * move) / range);
  const plusDI = share(plusMoves);
  const minusDI = share(minusMoves);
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
  rsi: single(({ close }, { period = 14 }) => {
    const changes = changeSeries(close);
    return strengthOf(rmaSeries(gainsOf(changes), period), rmaSeries(lossesOf(changes), period));
  }),
  atr: single((columns, { period = 14 }) => rmaSeries(trueRange(columns, 'HIGH_LOW'), period)),
  cci: single((columns, { period = 14 }) => {
    const prices = typicalPrice(columns);
    const means = smaSeries(prices, period);
    const deviations = meanDeviationSeries(prices, period);
    return mapSeries(prices, (price, index) => (price - means[index]!) / (CCI_SCALE * deviations[index]!) || 0);
  }),
  mfi: single((columns, { period = 14 }) => {
    const prices = typicalPrice(columns);
    const changes = changeSeries(prices);
    const flow = (direction: 1 | -1): NumberSeries =>
      sumSeries(mapSeries(changes, (change, index) => (change * direction > 0 || Number.isNaN(change) ? prices[index]! * columns.volume[index]! : 0)), period);
    return strengthOf(flow(1), flow(-1));
  }),
  roc: single(({ close }, { period = 12 }) => mapSeries(changeSeries(close, period), (change, index) => (100 * change) / close[index - period]!)),
  cmo: single(({ close }, { period = 14 }) => {
    const changes = changeSeries(close);
    return combineSeries(sumSeries(gainsOf(changes), period), sumSeries(lossesOf(changes), period), (gain, loss) => (100 * (gain - loss)) / (gain + loss));
  }),
  vwap: single(dailyVwap),
  obv: single(onBalanceVolume),
  wpr: single(({ high, low, close }, { period = 14 }) => {
    const tops = highestSeries(high, period);
    const bottoms = lowestSeries(low, period);
    return mapSeries(close, (value, index) => (100 * (value - tops[index]!)) / (tops[index]! - bottoms[index]!));
  }),
  tsi: single(({ close }, { shortPeriod = 13, longPeriod = 25 }) => {
    const changes = changeSeries(close);
    const smoothed = (source: NumberSeries): NumberSeries => emaSeries(emaSeries(source, longPeriod), shortPeriod);
    return combineSeries(smoothed(changes), smoothed(mapSeries(changes, Math.abs)), (momentum, strength) => momentum / strength);
  }),
  sar: single((columns, { start = 0.02, increment = 0.02, max = 0.2 }) => parabolicSar(columns, start, increment, max)),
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
    const raw = mapSeries(close, (value, index) => (100 * (value - bottoms[index]!)) / (tops[index]! - bottoms[index]!));
    const k = smaSeries(raw, smoothK);
    return { k, d: smaSeries(k, smoothD) };
  },
  kc: (columns, { period = 20, multiplier = 2 }) => {
    const ranges = emaSeries(trueRange(columns, 'MISSING'), period);
    const middle = combineSeries(emaSeries(columns.close, period), ranges, (mean, range) => (Number.isNaN(range) ? NaN : mean));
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
    Object.entries(outputs).map(([name, series]) => [name, series.map((value) => (Number.isNaN(value) ? null : value))]),
  );
};
