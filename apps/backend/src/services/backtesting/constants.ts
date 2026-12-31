import type { WalkForwardConfig } from './walk-forward';

export interface FullSystemPreset {
  name: 'quick' | 'balanced' | 'thorough';
  mlThresholds: number[];
  pyramiding: {
    profitThreshold: number[];
    scaleFactor: number[];
    maxEntries: number[];
  };
  trailingStop: {
    minTrailingDistancePercent: number[];
  };
  walkForward: boolean;
  topResultsForValidation: number;
}

export const OPTIMIZATION_PRESETS: Record<FullSystemPreset['name'], FullSystemPreset> = {
  quick: {
    name: 'quick',
    mlThresholds: [0.05, 0.07],
    pyramiding: {
      profitThreshold: [0.01],
      scaleFactor: [0.8],
      maxEntries: [3, 5],
    },
    trailingStop: {
      minTrailingDistancePercent: [0.002],
    },
    walkForward: false,
    topResultsForValidation: 0,
  },
  balanced: {
    name: 'balanced',
    mlThresholds: [0.03, 0.05, 0.07, 0.10],
    pyramiding: {
      profitThreshold: [0.005, 0.01, 0.015],
      scaleFactor: [0.7, 0.8, 0.9],
      maxEntries: [3, 5],
    },
    trailingStop: {
      minTrailingDistancePercent: [0.001, 0.002],
    },
    walkForward: true,
    topResultsForValidation: 10,
  },
  thorough: {
    name: 'thorough',
    mlThresholds: [0.02, 0.03, 0.05, 0.07, 0.10, 0.15],
    pyramiding: {
      profitThreshold: [0.003, 0.005, 0.01, 0.015, 0.02],
      scaleFactor: [0.6, 0.7, 0.8, 0.9, 1.0],
      maxEntries: [2, 3, 4, 5],
    },
    trailingStop: {
      minTrailingDistancePercent: [0.001, 0.0015, 0.002, 0.003],
    },
    walkForward: true,
    topResultsForValidation: 20,
  },
};

export const VALIDATION_WINDOWS: WalkForwardConfig = {
  trainingWindowMonths: 6,
  testingWindowMonths: 2,
  stepMonths: 2,
  minWindowCount: 3,
};

export const FULL_SYSTEM_SCORE = {
  SHARPE_WEIGHT: 0.35,
  PROFIT_FACTOR_WEIGHT: 0.25,
  DRAWDOWN_WEIGHT: 0.2,
  WIN_RATE_WEIGHT: 0.2,
  FULL_SCORE_SHARPE: 3,
} as const;
