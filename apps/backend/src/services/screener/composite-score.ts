import { COMPOSITE_SCORE } from './constants';

type IndicatorValues = Partial<Record<string, number | null>>;

interface CompositeScoreInput {
  indicators: IndicatorValues;
  matchedFilters: number;
  totalFilters: number;
}

const isWithin = (value: number, { min, max }: { min: number; max: number }): boolean => value >= min && value <= max;

const filtersScore = (matchedFilters: number, totalFilters: number): number =>
  totalFilters > 0 ? (matchedFilters / totalFilters) * COMPOSITE_SCORE.FILTERS_WEIGHT : COMPOSITE_SCORE.WITHOUT_FILTERS;

const rsiScore = (rsi: number | null): number => {
  if (rsi === null) return 0;
  if (isWithin(rsi, COMPOSITE_SCORE.RSI_NEUTRAL)) return COMPOSITE_SCORE.RSI_NEUTRAL.score;
  if (isWithin(rsi, COMPOSITE_SCORE.RSI_LEANING)) return COMPOSITE_SCORE.RSI_LEANING.score;
  return COMPOSITE_SCORE.RSI_EXTREME_SCORE;
};

const adxScore = (adx: number | null): number =>
  adx !== null && adx > COMPOSITE_SCORE.ADX_TRENDING_ABOVE ? Math.min(COMPOSITE_SCORE.ADX_MAX_SCORE, adx * COMPOSITE_SCORE.ADX_WEIGHT) : 0;

const volumeScore = (volumeRatio: number | null): number =>
  volumeRatio !== null && volumeRatio > COMPOSITE_SCORE.VOLUME_RATIO_ABOVE
    ? Math.min(COMPOSITE_SCORE.VOLUME_RATIO_MAX_SCORE, volumeRatio * COMPOSITE_SCORE.VOLUME_RATIO_WEIGHT)
    : 0;

export const computeCompositeScore = ({ indicators, matchedFilters, totalFilters }: CompositeScoreInput): number => {
  const score = filtersScore(matchedFilters, totalFilters)
    + rsiScore(indicators['RSI'] ?? null)
    + adxScore(indicators['ADX'] ?? null)
    + volumeScore(indicators['VOLUME_RATIO'] ?? null);
  return Math.min(COMPOSITE_SCORE.MAX, score);
};
