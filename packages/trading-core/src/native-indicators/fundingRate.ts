export interface FundingRateData {
  timestamp: number;
  rate: number;
  symbol?: string;
}

export interface FundingRateResult {
  current: number | null;
  average: number | null;
  cumulative: number | null;
  isExtreme: boolean;
  direction: 'positive' | 'negative' | 'neutral';
}

export interface FundingRateConfig {
  extremeThreshold: number;
  averagePeriod: number;
}

export interface FundingRateSignal {
  signal: 'long' | 'short' | 'none';
  strength: number;
}

const DEFAULT_CONFIG: FundingRateConfig = {
  extremeThreshold: 0.1,
  averagePeriod: 7,
};

const FUNDINGS_PER_DAY = 3;
const NEUTRAL_RATE = 0.01;
const STRENGTH_AT_THE_THRESHOLD = 50;
const MAX_STRENGTH = 100;

const directionOf = (rate: number): FundingRateResult['direction'] => {
  if (rate > NEUTRAL_RATE) return 'positive';
  return rate < -NEUTRAL_RATE ? 'negative' : 'neutral';
};

export const calculateFundingRate = (data: FundingRateData[], config: Partial<FundingRateConfig> = {}): FundingRateResult => {
  const { averagePeriod, extremeThreshold } = { ...DEFAULT_CONFIG, ...config };
  const newestFirst = [...data].sort((first, second) => second.timestamp - first.timestamp);
  const [newest] = newestFirst;
  if (!newest) return { current: null, average: null, cumulative: null, isExtreme: false, direction: 'neutral' };

  const recent = newestFirst.slice(0, averagePeriod * FUNDINGS_PER_DAY);
  const cumulative = recent.reduce((sum, { rate }) => sum + rate, 0);

  return {
    current: newest.rate,
    average: recent.length > 0 ? cumulative / recent.length : newest.rate,
    cumulative,
    isExtreme: Math.abs(newest.rate) >= extremeThreshold,
    direction: directionOf(newest.rate),
  };
};

export const detectFundingRateSignal = (data: FundingRateData[], config: Partial<FundingRateConfig> = {}): FundingRateSignal => {
  const { extremeThreshold } = { ...DEFAULT_CONFIG, ...config };
  const { current, isExtreme } = calculateFundingRate(data, config);
  if (current === null || !isExtreme) return { signal: 'none', strength: 0 };

  return {
    signal: current < 0 ? 'long' : 'short',
    strength: Math.min(MAX_STRENGTH, Math.abs(current / extremeThreshold) * STRENGTH_AT_THE_THRESHOLD),
  };
};
