import { roundQuantity } from '@marketmind/risk';
import { calculateKellyPercentage } from '@marketmind/trading-core';
import { POSITION_SIZING_CONFIG } from '@marketmind/types';

const {
  DEFAULT_MIN_PERCENT,
  DEFAULT_MAX_PERCENT,
  DEFAULT_RISK_PER_TRADE,
  DEFAULT_KELLY_FRACTION,
  DEFAULT_WIN_RATE,
  DEFAULT_AVG_WIN_PERCENT,
  DEFAULT_AVG_LOSS_PERCENT,
  DEFAULT_FIXED_PERCENT,
  DEFAULT_RISK_PERCENT,
  VOLATILITY_TARGET,
} = POSITION_SIZING_CONFIG;

export interface PositionSizingConfig {
  method: 'risk-based' | 'kelly' | 'volatility' | 'fixed-fractional';
  riskPerTrade?: number;
  winRate?: number;
  avgWinPercent?: number;
  avgLossPercent?: number;
  kellyFraction?: number;
  atr?: number;
  fixedPercent?: number;
  minPositionPercent?: number;
  maxPositionPercent?: number;
}

export interface PositionSizingResult {
  positionPercent: number;
  positionSize: number;
  positionValue: number;
  method: string;
  riskAmount: number;
  rationale?: string;
}

interface SizingInput {
  equity: number;
  entryPrice: number;
  stopLoss: number | undefined;
  config: PositionSizingConfig;
}

interface Sizing {
  positionPercent: number;
  rationale: string;
}

const clampPercent = (percent: number, min: number, max: number): number => Math.max(min, Math.min(max, percent));

const riskBasedSizing = ({ equity, entryPrice, stopLoss, config: { riskPerTrade = DEFAULT_RISK_PER_TRADE } }: SizingInput): Sizing => {
  if (!stopLoss || stopLoss === entryPrice) {
    return { positionPercent: DEFAULT_FIXED_PERCENT, rationale: `No stop loss - using fixed ${DEFAULT_FIXED_PERCENT}%` };
  }

  const riskAmount = equity * (riskPerTrade / 100);
  const stopDistancePercent = (Math.abs(entryPrice - stopLoss) / entryPrice) * 100;
  const positionValue = riskAmount / (stopDistancePercent / 100);
  return {
    positionPercent: (positionValue / equity) * 100,
    rationale: `Risk ${riskPerTrade}% of equity ($${riskAmount.toFixed(2)}) with ${stopDistancePercent.toFixed(2)}% stop`,
  };
};

const kellySizing = ({ config }: SizingInput): Sizing => {
  const {
    winRate = DEFAULT_WIN_RATE,
    avgWinPercent = DEFAULT_AVG_WIN_PERCENT,
    avgLossPercent = DEFAULT_AVG_LOSS_PERCENT,
    kellyFraction = DEFAULT_KELLY_FRACTION,
  } = config;
  const winLossRatio = avgWinPercent / avgLossPercent;
  const kellyPercent = calculateKellyPercentage(winRate, winLossRatio);
  const positionPercent = clampPercent(kellyPercent * kellyFraction, DEFAULT_MIN_PERCENT, DEFAULT_MAX_PERCENT);
  return {
    positionPercent,
    rationale: `Kelly: WR=${(winRate * 100).toFixed(1)}%, R:R=${winLossRatio.toFixed(2)}, Raw=${kellyPercent.toFixed(1)}%, Adjusted=${positionPercent.toFixed(1)}% (${kellyFraction}x Kelly)`,
  };
};

const volatilitySizing = ({ entryPrice, config: { atr } }: SizingInput): Sizing => {
  if (!atr) return { positionPercent: DEFAULT_FIXED_PERCENT, rationale: `No ATR available - using fixed ${DEFAULT_FIXED_PERCENT}%` };

  const atrPercent = (atr / entryPrice) * 100;
  const positionPercent = (VOLATILITY_TARGET.BASELINE_POSITION * VOLATILITY_TARGET.TARGET_ATR_PERCENT) / atrPercent;
  return { positionPercent, rationale: `Volatility-adjusted: ATR=${atrPercent.toFixed(2)}% → ${positionPercent.toFixed(1)}% position` };
};

const fixedSizing = ({ config: { fixedPercent = DEFAULT_FIXED_PERCENT } }: SizingInput): Sizing => ({
  positionPercent: fixedPercent,
  rationale: `Fixed ${fixedPercent}% of equity`,
});

const SIZING_BY_METHOD: Record<PositionSizingConfig['method'], (input: SizingInput) => Sizing> = {
  'risk-based': riskBasedSizing,
  kelly: kellySizing,
  volatility: volatilitySizing,
  'fixed-fractional': fixedSizing,
};

export const calculatePositionSize = (
  equity: number,
  entryPrice: number,
  stopLoss: number | undefined,
  config: PositionSizingConfig,
): PositionSizingResult => {
  const { method, minPositionPercent = DEFAULT_MIN_PERCENT, maxPositionPercent = DEFAULT_MAX_PERCENT } = config;
  const sizing = SIZING_BY_METHOD[method]({ equity, entryPrice, stopLoss, config });
  const positionPercent = clampPercent(sizing.positionPercent, minPositionPercent, maxPositionPercent);
  const positionValue = equity * (positionPercent / 100);
  const positionSize = positionValue / entryPrice;

  return {
    positionPercent,
    positionSize: roundQuantity(positionSize),
    positionValue,
    method,
    riskAmount: stopLoss ? Math.abs(entryPrice - stopLoss) * positionSize : positionValue * DEFAULT_RISK_PERCENT,
    rationale: sizing.rationale,
  };
};
