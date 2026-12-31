export interface RelativeStrengthResult {
  ratio: number | null;
  change: number | null;
  changePercent: number | null;
  outperforming: boolean;
  strength: 'strong' | 'moderate' | 'weak' | 'underperforming';
}

export interface RelativeStrengthConfig {
  period: number;
  outperformThreshold: number;
}

const DEFAULT_CONFIG: RelativeStrengthConfig = {
  period: 14,
  outperformThreshold: 1.0,
};

const STRONG_RATIO = 1.5;
const MODERATE_RATIO = 1.2;

const strengthOf = (ratio: number): RelativeStrengthResult['strength'] => {
  if (ratio > STRONG_RATIO) return 'strong';
  if (ratio > MODERATE_RATIO) return 'moderate';
  return ratio >= 1 ? 'weak' : 'underperforming';
};

const ratioAt = (assetCloses: number[], baseCloses: number[], index: number): number | null => {
  const asset = assetCloses[index];
  const base = baseCloses[index];
  return asset === undefined || !base ? null : asset / base;
};

export const calculateRelativeStrength = (
  assetCloses: number[],
  baseCloses: number[],
  config: Partial<RelativeStrengthConfig> = {},
): RelativeStrengthResult => {
  const { outperformThreshold, period } = { ...DEFAULT_CONFIG, ...config };
  const lastIndex = Math.min(assetCloses.length, baseCloses.length) - 1;
  const ratio = ratioAt(assetCloses, baseCloses, lastIndex);
  if (ratio === null) return { ratio: null, change: null, changePercent: null, outperforming: false, strength: 'weak' };

  const previousRatio = ratioAt(assetCloses, baseCloses, lastIndex - period);
  const change = previousRatio ? ratio - previousRatio : null;

  return {
    ratio,
    change,
    changePercent: previousRatio && change !== null ? (change / previousRatio) * 100 : null,
    outperforming: ratio > outperformThreshold,
    strength: strengthOf(ratio),
  };
};
