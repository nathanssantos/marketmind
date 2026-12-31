import { KELLY_CRITERION, KELLY_FRACTION_RULES as RULES } from '../constants';

export const calculateKellyPercentage = (winRate: number, avgRiskReward: number): number =>
  ((winRate * avgRiskReward - (1 - winRate)) / avgRiskReward) * 100;

const profitFactorAdjustment = (profitFactor: number): number => {
  if (profitFactor > RULES.PROFIT_FACTOR.HIGH) return RULES.PROFIT_FACTOR.ADJUSTMENT;
  return profitFactor < RULES.PROFIT_FACTOR.LOW ? -RULES.PROFIT_FACTOR.ADJUSTMENT : 0;
};

const drawdownAdjustment = (maxDrawdownPercent: number): number => {
  if (maxDrawdownPercent > RULES.DRAWDOWN.HIGH_PERCENT) return -RULES.DRAWDOWN.PENALTY;
  return maxDrawdownPercent < RULES.DRAWDOWN.LOW_PERCENT ? RULES.DRAWDOWN.BONUS : 0;
};

export const calculateOptimalKellyFraction = (winRate: number, profitFactor: number, maxDrawdownPercent: number): number => {
  const fraction = KELLY_CRITERION.FRACTIONAL_KELLY
    + (winRate > RULES.WIN_RATE.GOOD ? RULES.WIN_RATE.BONUS : 0)
    + profitFactorAdjustment(profitFactor)
    + drawdownAdjustment(maxDrawdownPercent);

  return Math.max(RULES.MIN, Math.min(RULES.MAX, fraction));
};
