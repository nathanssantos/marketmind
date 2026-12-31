





export interface AdaptiveConditions {
  drawdownPercent: number;
  volatilityLevel: 'low' | 'normal' | 'high' | 'extreme';
  consecutiveLosses: number;
  consecutiveWins: number;
  recentWinRate?: number;
}

export interface AdaptiveSizeResult {
  adjustedPercent: number;
  multiplier: number;
  rationale: string;
}
