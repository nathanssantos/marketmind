export const calculateKellyPercentage = (winRate: number, avgRiskReward: number): number =>
  ((winRate * avgRiskReward - (1 - winRate)) / avgRiskReward) * 100;
