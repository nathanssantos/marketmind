import { KELLY_CRITERION } from '../constants';

export const calculateKellyPercentage = (
  winRate: number,
  avgRiskReward: number
): number => {
  const p = winRate;
  const q = 1 - winRate;
  const b = avgRiskReward;

  return ((p * b - q) / b) * 100;
};

export const calculateOptimalKellyFraction = (
  winRate: number,
  profitFactor: number,
  maxDrawdownPercent: number
): number => {
  let kellyFraction = KELLY_CRITERION.FRACTIONAL_KELLY;

  if (winRate > 0.5) {
    kellyFraction += 0.05;
  }

  if (profitFactor > 2.0) {
    kellyFraction += 0.1;
  } else if (profitFactor < 1.2) {
    kellyFraction -= 0.1;
  }

  if (maxDrawdownPercent > 20) {
    kellyFraction -= 0.15;
  } else if (maxDrawdownPercent < 5) {
    kellyFraction += 0.05;
  }

  return Math.max(0.1, Math.min(0.5, kellyFraction));
};
