import type {
  ConfluenceResult,
  FilterContribution,
  FilterResults,
  PositionSide,
  RecommendationLevel,
} from '@marketmind/types';

export const CONFLUENCE_WEIGHTS = {
  mtfFilter: 25,
  btcCorrelation: 20,
  marketRegime: 15,
  trend: 15,
  adxStrength: 10,
  volume: 10,
  fundingRate: 5,
} as const;

export const CONFLUENCE_CONFIG = {
  MINIMUM_SCORE: 60,
  ALIGNMENT_BONUS: 10,
} as const;

export type { ConfluenceResult, FilterResults };

const STRONG_ENTRY_PERCENT = 80;
const MODERATE_ENTRY_PERCENT = 65;
const WEAK_ENTRY_PERCENT = 50;

const RECOMMENDATION_FROM_PERCENT: [number, RecommendationLevel][] = [
  [STRONG_ENTRY_PERCENT, 'STRONG_ENTRY'],
  [MODERATE_ENTRY_PERCENT, 'MODERATE_ENTRY'],
  [WEAK_ENTRY_PERCENT, 'WEAK_ENTRY'],
];

const FULL_SCORE = 100;
const STRONG_TREND_ADX = 20;

const getRecommendation = (scorePercent: number): RecommendationLevel =>
  RECOMMENDATION_FROM_PERCENT.find(([from]) => scorePercent >= from)?.[1] ?? 'NO_ENTRY';

interface FilterOutcome {
  isAllowed: boolean;
  reason: string;
}

const scoreAllOrNothing = (filterName: string, maxScore: number, outcome: FilterOutcome | null | undefined): FilterContribution[] =>
  outcome
    ? [{ filterName, passed: outcome.isAllowed, score: outcome.isAllowed ? maxScore : 0, maxScore, reason: outcome.reason }]
    : [];

const scoreBtcCorrelation = (outcome: FilterResults['btcCorrelation'], direction: PositionSide): FilterContribution[] => {
  if (!outcome) return [];
  const { isAllowed, correlationScore, reason } = outcome;
  const maxScore = CONFLUENCE_WEIGHTS.btcCorrelation;
  const btcScore = direction === 'SHORT' ? FULL_SCORE - correlationScore : correlationScore;
  return [{
    filterName: 'BTC Correlation',
    passed: isAllowed,
    score: isAllowed ? Math.round(maxScore * (btcScore / FULL_SCORE)) : 0,
    maxScore,
    reason: `${reason} (score: ${btcScore})`,
  }];
};

const trendOutcome = (isAllowed: FilterResults['trendAllowed']): FilterOutcome | undefined =>
  isAllowed === undefined
    ? undefined
    : { isAllowed, reason: isAllowed ? 'Price aligned with trend' : 'Price against trend' };

const scoreAdx = (adxValue: FilterResults['adxValue']): FilterContribution[] => {
  if (adxValue === undefined || adxValue === null) return [];
  const maxScore = CONFLUENCE_WEIGHTS.adxStrength;
  const passed = adxValue >= STRONG_TREND_ADX;
  return [{
    filterName: 'ADX Strength',
    passed,
    score: passed ? maxScore : Math.min(Math.floor(maxScore * (adxValue / STRONG_TREND_ADX)), maxScore),
    maxScore,
    reason: `ADX: ${adxValue.toFixed(1)} (${passed ? 'strong' : 'weak'} trend)`,
  }];
};

interface ConfluenceScoreOptions {
  direction: PositionSide;
  minimumPercent?: number;
}

export const calculateConfluenceScore = (
  results: FilterResults,
  { direction, minimumPercent = CONFLUENCE_CONFIG.MINIMUM_SCORE }: ConfluenceScoreOptions,
): ConfluenceResult => {
  const contributions = [
    ...scoreAllOrNothing('MTF Filter', CONFLUENCE_WEIGHTS.mtfFilter, results.mtf),
    ...scoreBtcCorrelation(results.btcCorrelation, direction),
    ...scoreAllOrNothing('Market Regime', CONFLUENCE_WEIGHTS.marketRegime, results.marketRegime),
    ...scoreAllOrNothing('Trend Filter', CONFLUENCE_WEIGHTS.trend, trendOutcome(results.trendAllowed)),
    ...scoreAdx(results.adxValue),
    ...scoreAllOrNothing('Volume', CONFLUENCE_WEIGHTS.volume, results.volume),
    ...scoreAllOrNothing('Funding Rate', CONFLUENCE_WEIGHTS.fundingRate, results.fundingRate),
  ];
  const hasScores = contributions.length > 0;
  const alignmentBonus = hasScores && contributions.every(({ passed }) => passed) ? CONFLUENCE_CONFIG.ALIGNMENT_BONUS : 0;
  const totalScore = contributions.reduce<number>((sum, { score }) => sum + score, alignmentBonus);
  const maxPossibleScore = contributions.reduce<number>((sum, { maxScore }) => sum + maxScore, CONFLUENCE_CONFIG.ALIGNMENT_BONUS);

  const scorePercent = hasScores ? (totalScore / maxPossibleScore) * FULL_SCORE : 0;
  const recommendation = getRecommendation(scorePercent);
  const isAllowed = hasScores && scorePercent >= minimumPercent;
  const blockedReason = hasScores
    ? `Confluence score ${scorePercent.toFixed(1)}% below minimum ${minimumPercent}% - trade blocked`
    : 'No data: none of the filters that score the confluence is on';

  return {
    isAllowed,
    totalScore,
    maxPossibleScore,
    scorePercent: Math.round(scorePercent),
    contributions,
    alignmentBonus,
    recommendation,
    reason: isAllowed
      ? `Confluence score ${totalScore}/${maxPossibleScore} (${scorePercent.toFixed(1)}%) - ${recommendation}`
      : blockedReason,
  };
};
