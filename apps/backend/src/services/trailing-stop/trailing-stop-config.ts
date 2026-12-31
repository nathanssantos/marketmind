import type { FibonacciProjectionData, PositionSide, TrailingStopOptimizationConfig } from '@marketmind/types';
import { calculateAutoStopOffset, resolveConfiguredTrailingActivationLevel, resolveTrailingActivationMode } from '@marketmind/utils';
import { TRAILING_STOP } from '../../constants';
import type { AutoTradingConfig, SymbolTrailingStopOverride } from '../../db/schema';
import {
    computeTrailingStopCore,
    type TrailingStopReason,
} from './trailing-stop-core';

export { calculateAutoStopOffset };

export const DEFAULT_TRAILING_STOP_CONFIG: TrailingStopOptimizationConfig = {
  minTrailingDistancePercent: 0.002,
  swingLookback: 3,
  useATRMultiplier: true,
  atrMultiplier: 2.0,
  trailingDistancePercent: TRAILING_STOP.PEAK_PROFIT_FLOOR,
  useVolatilityBasedThresholds: true,
  marketType: 'FUTURES',
  useBnbDiscount: false,
};

const numberIn = (stored: string | null | undefined): number | undefined => stored ? parseFloat(stored) : undefined;

const trailingDistanceIn = (config: SymbolTrailingStopOverride | AutoTradingConfig | null, side: PositionSide): number | undefined =>
  numberIn(side === 'LONG' ? config?.trailingDistancePercentLong : config?.trailingDistancePercentShort);

const isActivatedByHand = (override: SymbolTrailingStopOverride | null, side: PositionSide): boolean =>
  (side === 'LONG' ? override?.manualTrailingActivatedLong : override?.manualTrailingActivatedShort) ?? false;

export const resolveTrailingStopConfig = (
  side: PositionSide,
  symbolOverride: SymbolTrailingStopOverride | null,
  walletConfig: AutoTradingConfig | null,
  baseConfig: TrailingStopOptimizationConfig
): TrailingStopOptimizationConfig => {
  const ownConfig = symbolOverride?.useIndividualConfig === true ? symbolOverride : null;
  const activationMode = resolveTrailingActivationMode({ side, symbolConfig: symbolOverride, walletConfig });

  return {
    ...baseConfig,
    activationPercentLong: resolveConfiguredTrailingActivationLevel({ side: 'LONG', symbolConfig: symbolOverride, walletConfig }),
    activationPercentShort: resolveConfiguredTrailingActivationLevel({ side: 'SHORT', symbolConfig: symbolOverride, walletConfig }),
    trailingDistancePercent: trailingDistanceIn(ownConfig, side) ?? trailingDistanceIn(walletConfig, side) ?? baseConfig.trailingDistancePercent,
    trailingDistanceMode: ownConfig?.trailingDistanceMode ?? walletConfig?.trailingDistanceMode ?? baseConfig.trailingDistanceMode ?? 'fixed',
    trailingStopOffsetPercent: numberIn(ownConfig?.trailingStopOffsetPercent)
      ?? numberIn(walletConfig?.trailingStopOffsetPercent)
      ?? baseConfig.trailingStopOffsetPercent
      ?? 0,
    useVolatilityBasedThresholds: ownConfig?.useAdaptiveTrailing ?? walletConfig?.useAdaptiveTrailing ?? baseConfig.useVolatilityBasedThresholds,
    forceActivated: activationMode === 'manual' && isActivatedByHand(symbolOverride, side),
  };
};

export interface TrailingStopUpdate {
  executionId: string;
  oldStopLoss: number | null;
  newStopLoss: number;
  reason: TrailingStopReason;
  isFirstActivation?: boolean;
  currentExtremePrice?: number;
}

export interface TrailingStopInput {
  entryPrice: number;
  currentPrice: number;
  currentStopLoss: number | null;
  side: PositionSide;
  takeProfit?: number | null;
  swingPoints: { price: number; type: 'high' | 'low' }[];
  atr?: number;
  highestPrice?: number;
  lowestPrice?: number;
  fibonacciProjection?: FibonacciProjectionData | null;
}

export interface TrailingStopResult {
  newStopLoss: number;
  reason: TrailingStopReason;
}

export { calculateATRTrailingStop, calculateProfitPercent, calculateProgressiveFloor, findBestSwingStop, shouldUpdateStopLoss } from './trailing-stop-core';

export const computeTrailingStop = (
  input: TrailingStopInput,
  config: TrailingStopOptimizationConfig
): TrailingStopResult | null => {
  const { entryPrice, currentPrice, currentStopLoss, side, takeProfit, swingPoints, highestPrice, lowestPrice, atr, fibonacciProjection } = input;
  const isLong = side === 'LONG';
  const useFibonacciThresholds = config.useFibonacciThresholds ?? false;

  return computeTrailingStopCore(
    {
      entryPrice,
      currentPrice,
      currentStopLoss,
      side,
      takeProfit,
      swingPoints,
      atr,
      highestPrice: isLong ? highestPrice : undefined,
      lowestPrice: isLong ? undefined : lowestPrice,
      fibonacciProjection,
    },
    {
      minTrailingDistancePercent: config.minTrailingDistancePercent,
      atrMultiplier: config.atrMultiplier,
      trailingDistancePercent: config.trailingDistancePercent,
      useFibonacciThresholds,
      activationPercentLong: config.activationPercentLong,
      activationPercentShort: config.activationPercentShort,
      forceActivated: config.forceActivated,
    }
  );
};
