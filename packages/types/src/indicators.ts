export const INDICATOR_PERIODS = {
  ADX_DEFAULT: 14,
} as const;

export const FILTER_THRESHOLDS = {
  ADX_TREND: 20,
  ADX_MIN: 25,
  ADX_STRONG: 40,
  ADX_VERY_STRONG: 45,
} as const;

export interface FairValueGap {
  index: number;
  type: 'bullish' | 'bearish';
  high: number;
  low: number;
  filled: boolean;
  timestamp: number;
}

export interface FVGResult {
  gaps: FairValueGap[];
}

