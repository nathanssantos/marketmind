import type { Kline, PositionSide } from '@marketmind/types';
import type { FibonacciTargetLevel } from '@marketmind/fibonacci';

export interface TradeValidationResult {
  isValid: boolean;
  reason?: string;
}

export interface MinNotionalInput {
  positionValue: number;
  minTradeValueUsd?: number;
}

export interface MinProfitInput {
  entryPrice: number;
  takeProfit: number | undefined;
  direction: PositionSide;
  minProfitPercent: number | undefined;
  commissionRate: number;
}

export interface VolatilityAdjustmentInput {
  klines: Kline[];
  entryPrice: number;
  klineIndex?: number;
  atrPeriod?: number;
  highVolatilityThreshold?: number;
  reductionFactor?: number;
}

export interface VolatilityAdjustmentResult {
  factor: number;
  atrPercent: number | null;
  isHighVolatility: boolean;
  rationale: string;
}

interface FibonacciProjectionData {
  levels: { level: number; price: number }[];
  primaryLevel: number;
}

export interface FibonacciResolverInput {
  fibonacciProjection: FibonacciProjectionData | null | undefined;
  entryPrice: number;
  direction: PositionSide;
  targetLevel?: FibonacciTargetLevel;
  targetLevelLong?: FibonacciTargetLevel;
  targetLevelShort?: FibonacciTargetLevel;
}

export interface FibonacciResolverResult {
  price: number | null;
  level: number | null;
  source: 'fibonacci' | 'fallback-1.618' | 'none';
}



