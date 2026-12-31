export interface LiquidationData {
  timestamp: number;
  longLiquidations: number;
  shortLiquidations: number;
  totalLiquidations: number;
  symbol?: string;
}

export interface LiquidationResult {
  longLiquidations: number;
  shortLiquidations: number;
  totalLiquidations: number;
  dominantSide: 'long' | 'short' | 'balanced';
  isCascade: boolean;
  cascadeStrength: number;
}

export interface LiquidationConfig {
  cascadeThreshold: number;
  lookbackPeriods: number;
  imbalanceThreshold: number;
}

const DEFAULT_CONFIG: LiquidationConfig = {
  cascadeThreshold: 50,
  lookbackPeriods: 6,
  imbalanceThreshold: 0.7,
};

const STRENGTH_AT_THE_THRESHOLD = 50;
const MAX_STRENGTH = 100;

const dominantSideOf = (longs: number, total: number, imbalanceThreshold: number): LiquidationResult['dominantSide'] => {
  if (total <= 0) return 'balanced';
  const longShare = longs / total;
  if (longShare > imbalanceThreshold) return 'long';
  return longShare < 1 - imbalanceThreshold ? 'short' : 'balanced';
};

export const calculateLiquidations = (data: LiquidationData[], config: Partial<LiquidationConfig> = {}): LiquidationResult => {
  const { cascadeThreshold, imbalanceThreshold, lookbackPeriods } = { ...DEFAULT_CONFIG, ...config };
  const recent = [...data].sort((first, second) => second.timestamp - first.timestamp).slice(0, lookbackPeriods);

  const longLiquidations = recent.reduce((sum, period) => sum + period.longLiquidations, 0);
  const shortLiquidations = recent.reduce((sum, period) => sum + period.shortLiquidations, 0);
  const totalLiquidations = longLiquidations + shortLiquidations;
  const isCascade = data.length > 0 && totalLiquidations >= cascadeThreshold;

  return {
    longLiquidations,
    shortLiquidations,
    totalLiquidations,
    dominantSide: dominantSideOf(longLiquidations, totalLiquidations, imbalanceThreshold),
    isCascade,
    cascadeStrength: isCascade ? Math.min(MAX_STRENGTH, (totalLiquidations / cascadeThreshold) * STRENGTH_AT_THE_THRESHOLD) : 0,
  };
};
