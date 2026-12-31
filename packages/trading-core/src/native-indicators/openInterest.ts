export interface OpenInterestData {
  timestamp: number;
  value: number;
  symbol?: string;
}

export interface OpenInterestResult {
  current: number | null;
  change: number | null;
  changePercent: number | null;
  trend: 'increasing' | 'decreasing' | 'stable';
  divergence: 'bullish' | 'bearish' | 'none';
}

export interface OpenInterestConfig {
  lookback: number;
  changeThreshold: number;
  trendPeriod: number;
}

const DEFAULT_CONFIG: OpenInterestConfig = {
  lookback: 10,
  changeThreshold: 5,
  trendPeriod: 5,
};

const percentChange = (from: number, to: number): number => (from === 0 ? 0 : ((to - from) / from) * 100);

const trendOf = (current: number, trendStart: number | undefined, changeThreshold: number): OpenInterestResult['trend'] => {
  if (trendStart === undefined) return 'stable';
  const change = ((current - trendStart) / trendStart) * 100;
  if (change > changeThreshold / 2) return 'increasing';
  return change < -changeThreshold / 2 ? 'decreasing' : 'stable';
};

const divergenceOf = (
  changePercent: number | null,
  priceChange: number | undefined,
  changeThreshold: number,
): OpenInterestResult['divergence'] => {
  if (changePercent === null || priceChange === undefined) return 'none';
  if (changePercent > changeThreshold && priceChange < 0) return 'bullish';
  return changePercent < -changeThreshold && priceChange > 0 ? 'bearish' : 'none';
};

export const calculateOpenInterest = (
  data: OpenInterestData[],
  priceChanges: number[] = [],
  config: Partial<OpenInterestConfig> = {},
): OpenInterestResult => {
  const { changeThreshold, lookback, trendPeriod } = { ...DEFAULT_CONFIG, ...config };
  const newestFirst = [...data].sort((first, second) => second.timestamp - first.timestamp).map(({ value }) => value);
  const [current] = newestFirst;
  if (current === undefined) return { current: null, change: null, changePercent: null, trend: 'stable', divergence: 'none' };

  const previous = newestFirst[lookback];
  const change = previous === undefined ? null : current - previous;
  const changePercent = previous === undefined ? null : percentChange(previous, current);

  return {
    current,
    change,
    changePercent,
    trend: trendOf(current, newestFirst[trendPeriod - 1], changeThreshold),
    divergence: divergenceOf(changePercent, priceChanges.at(-1), changeThreshold),
  };
};
