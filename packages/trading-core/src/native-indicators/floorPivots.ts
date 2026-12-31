interface CandlePrices {
  high: number;
  low: number;
  close: number;
  open: number;
}

const PIVOT_LEVELS = ['pivot', 'r1', 'r2', 'r3', 's1', 's2', 's3'] as const;

type FloorPivotLevels = Record<(typeof PIVOT_LEVELS)[number], number>;

export type FloorPivotSeriesResult = Record<(typeof PIVOT_LEVELS)[number], (number | null)[]>;

export type FloorPivotType = 'standard' | 'fibonacci' | 'woodie' | 'camarilla' | 'demark';

interface LevelDistances {
  first: number;
  second: number;
  third: number;
}

const FIBONACCI_SHARES: LevelDistances = { first: 0.382, second: 0.618, third: 1 };
const CAMARILLA_RANGE_FACTOR = 1.1;
const CAMARILLA_DIVISORS: LevelDistances = { first: 12, second: 6, third: 4 };
const DEMARK_SHARES: LevelDistances = { first: 0, second: 0.5, third: 1 };

const scaledBy = (distances: LevelDistances, scale: (distance: number) => number): LevelDistances => ({
  first: scale(distances.first),
  second: scale(distances.second),
  third: scale(distances.third),
});

const averagePrice = ({ high, low, close }: CandlePrices): number => (high + low + close) / 3;

const levelsAroundPivot = (pivot: number, { high, low }: CandlePrices): FloorPivotLevels => ({
  pivot,
  r1: 2 * pivot - low,
  r2: pivot + (high - low),
  r3: high + 2 * (pivot - low),
  s1: 2 * pivot - high,
  s2: pivot - (high - low),
  s3: low - 2 * (high - pivot),
});

const levelsAtDistances = (
  pivot: number,
  { resistance, support }: { resistance: number; support: number },
  { first, second, third }: LevelDistances,
): FloorPivotLevels => ({
  pivot,
  r1: resistance + first,
  r2: resistance + second,
  r3: resistance + third,
  s1: support - first,
  s2: support - second,
  s3: support - third,
});

const demarkSum = ({ high, low, close, open }: CandlePrices): number => {
  if (close < open) return high + 2 * low + close;
  return close > open ? 2 * high + low + close : high + low + 2 * close;
};

const LEVELS_BY_TYPE: Record<FloorPivotType, (candle: CandlePrices) => FloorPivotLevels> = {
  standard: (candle) => levelsAroundPivot(averagePrice(candle), candle),
  woodie: (candle) => levelsAroundPivot((candle.high + candle.low + 2 * candle.close) / 4, candle),
  fibonacci: (candle) => {
    const pivot = averagePrice(candle);
    const range = candle.high - candle.low;
    return levelsAtDistances(pivot, { resistance: pivot, support: pivot }, scaledBy(FIBONACCI_SHARES, (share) => share * range));
  },
  camarilla: (candle) => {
    const range = (candle.high - candle.low) * CAMARILLA_RANGE_FACTOR;
    return levelsAtDistances(
      averagePrice(candle),
      { resistance: candle.close, support: candle.close },
      scaledBy(CAMARILLA_DIVISORS, (divisor) => range / divisor),
    );
  },
  demark: (candle) => {
    const sum = demarkSum(candle);
    const range = candle.high - candle.low;
    return levelsAtDistances(
      sum / 4,
      { resistance: sum / 2 - candle.low, support: sum / 2 - candle.high },
      scaledBy(DEMARK_SHARES, (share) => share * range),
    );
  },
};

export const calculateFloorPivotSeries = (
  highs: number[],
  lows: number[],
  closes: number[],
  opens?: number[],
  type: FloorPivotType = 'standard',
): FloorPivotSeriesResult => {
  const levelsByCandle = closes.map((_, index) => {
    const high = highs[index - 1];
    const low = lows[index - 1];
    const close = closes[index - 1];
    if (high === undefined || low === undefined || close === undefined) return null;
    return LEVELS_BY_TYPE[type]({ high, low, close, open: opens?.[index - 1] ?? close });
  });

  return Object.fromEntries(
    PIVOT_LEVELS.map((level) => [level, levelsByCandle.map((levels) => levels?.[level] ?? null)]),
  ) as FloorPivotSeriesResult;
};
