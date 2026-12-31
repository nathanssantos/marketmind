import { roundQuantity } from '@marketmind/risk';
import type { Kline, PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import {
  evaluateDynamicConditions,
  type DynamicPyramidConfig,
} from './dynamic-pyramid-evaluator';
import {
  evaluateFiboPyramidTrigger,
  usedFiboLevels,
  type FiboPyramidConfig,
} from './fibonacci-pyramid-evaluator';
import { logger } from '../../logging/logger';
import {
  calculateBaseSize,
  calculateWeightedAvgPrice,
  countEntries,
  logPyramidDecision,
  oldestEntry,
  type PyramidConfig,
  type PyramidEvaluation,
} from './pyramid-calculations';
import { profitPercentOf, sixDecimals } from './pyramid-math';
import { pyramidEntrySize, pyramidScaleFactor } from './pyramid-entry-size';

export interface PyramidCheck {
  userId: string;
  walletId: string;
  symbol: string;
  direction: PositionSide;
  currentPrice: number;
  config?: Partial<PyramidConfig>;
}

interface DynamicPyramidCheck extends PyramidCheck {
  evaluateStatic: (check: PyramidCheck) => Promise<PyramidEvaluation>;
  klines: Kline[];
  config: PyramidConfig;
}

export const evaluateDynamicPyramid = async ({ evaluateStatic, userId, walletId, symbol, direction, currentPrice, klines, config }: DynamicPyramidCheck): Promise<PyramidEvaluation> => {
  const dynamicConfig: DynamicPyramidConfig = {
    useAtr: config.useAtr, useAdx: config.useAdx, useRsi: config.useRsi,
    adxThreshold: config.adxThreshold, rsiLowerBound: config.rsiLowerBound,
    rsiUpperBound: config.rsiUpperBound, baseMinDistance: config.minDistance,
    baseScaleFactor: config.scaleFactor, leverage: config.leverage,
    leverageAware: config.leverageAware,
  };

  const dynamicEval = await evaluateDynamicConditions(klines, dynamicConfig);

  if (!dynamicEval.canPyramid) {
    logPyramidDecision('REJECTED', symbol, direction, {
      Mode: 'dynamic', Reason: dynamicEval.reason,
      ADX: dynamicEval.adxValue?.toFixed(2) ?? 'N/A',
      'ADX Threshold': config.adxThreshold,
      RSI: dynamicEval.rsiValue?.toFixed(2) ?? 'N/A',
      'RSI Range': `${config.rsiLowerBound}-${config.rsiUpperBound}`,
      ATR: dynamicEval.atrValue === null ? 'N/A' : sixDecimals(dynamicEval.atrValue),
      'Adj Scale': dynamicEval.adjustedScaleFactor.toFixed(3),
      'Adj Distance': dynamicEval.adjustedMinDistance.toFixed(4),
    });

    return {
      canPyramid: false, reason: dynamicEval.reason, suggestedSize: 0,
      currentEntries: 0, maxEntries: config.maxEntries, profitPercent: 0,
      exposurePercent: 0, adxValue: dynamicEval.adxValue, mode: 'dynamic',
      adjustedScaleFactor: dynamicEval.adjustedScaleFactor,
      adjustedMinDistance: dynamicEval.adjustedMinDistance,
    };
  }

  const adjustedConfig: Partial<PyramidConfig> = {
    ...config,
    minDistance: dynamicEval.adjustedMinDistance,
  };

  const staticEval = await evaluateStatic({ userId, walletId, symbol, direction, currentPrice, config: adjustedConfig });

  if (staticEval.canPyramid) {
    logPyramidDecision('APPROVED', symbol, direction, {
      Mode: 'dynamic',
      'Entry #': `${staticEval.currentEntries + 1}/${staticEval.maxEntries}`,
      'Profit %': `${(staticEval.profitPercent * 100).toFixed(2)}%`,
      ADX: dynamicEval.adxValue?.toFixed(2) ?? 'N/A',
      RSI: dynamicEval.rsiValue?.toFixed(2) ?? 'N/A',
      ATR: dynamicEval.atrValue === null ? 'N/A' : sixDecimals(dynamicEval.atrValue),
      'Base Scale': config.scaleFactor.toFixed(2),
      'Adj Scale': dynamicEval.adjustedScaleFactor.toFixed(3),
      'Adj Distance': `${(dynamicEval.adjustedMinDistance * 100).toFixed(2)}%`,
      'Pyramid Size': sixDecimals(staticEval.suggestedSize),
      Leverage: config.leverage,
    });
  }

  return {
    ...staticEval, adxValue: dynamicEval.adxValue, mode: 'dynamic',
    adjustedScaleFactor: dynamicEval.adjustedScaleFactor,
    adjustedMinDistance: dynamicEval.adjustedMinDistance,
  };
};

interface FibonacciPyramidCheck {
  userId: string;
  walletId: string;
  symbol: string;
  direction: PositionSide;
  currentPrice: number;
  stopLoss: number | null;
  config: PyramidConfig;
}

export const evaluateFibonacciPyramid = async ({ userId, walletId, symbol, direction, currentPrice, stopLoss, config }: FibonacciPyramidCheck): Promise<PyramidEvaluation> => {
  const openExecutions = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.userId, userId),
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.side, direction),
        eq(tradeExecutions.status, 'open')
      )
    );

  const firstEntry = oldestEntry(openExecutions);
  if (!firstEntry) {
    return { canPyramid: false, reason: 'No existing position to pyramid into', suggestedSize: 0, currentEntries: 0, maxEntries: config.maxEntries, profitPercent: 0, exposurePercent: 0, mode: 'fibonacci' };
  }

  const currentEntries = countEntries(openExecutions);

  if (currentEntries >= config.maxEntries) {
    return { canPyramid: false, reason: `Maximum entries reached (${config.maxEntries})`, suggestedSize: 0, currentEntries, maxEntries: config.maxEntries, profitPercent: 0, exposurePercent: 0, mode: 'fibonacci' };
  }

  const avgEntryPrice = calculateWeightedAvgPrice(openExecutions);
  const effectiveStopLoss = stopLoss ?? parseFloat(openExecutions[0]?.stopLoss ?? '0');

  if (effectiveStopLoss === 0) {
    return { canPyramid: false, reason: 'Stop loss required for Fibonacci pyramid mode', suggestedSize: 0, currentEntries, maxEntries: config.maxEntries, profitPercent: 0, exposurePercent: 0, mode: 'fibonacci' };
  }

  const fiboConfig: FiboPyramidConfig = {
    enabledLevels: config.fiboLevels, leverage: config.leverage,
    leverageAware: config.leverageAware, baseScaleFactor: config.scaleFactor,
  };

  const fiboEval = evaluateFiboPyramidTrigger({
    usedLevels: usedFiboLevels(firstEntry.usedFibonacciLevels),
    direction,
    entryPrice: avgEntryPrice,
    stopLoss: effectiveStopLoss,
    currentPrice,
    config: fiboConfig,
  });

  const profitPercent = profitPercentOf(direction, avgEntryPrice, currentPrice);

  if (!fiboEval.canPyramid) {
    logPyramidDecision('REJECTED', symbol, direction, {
      Mode: 'fibonacci', Reason: fiboEval.reason,
      'Entry #': `${currentEntries}/${config.maxEntries}`,
      'Avg Entry': avgEntryPrice.toFixed(4), 'Current Price': currentPrice.toFixed(4),
      'Stop Loss': effectiveStopLoss.toFixed(4), 'Profit %': `${(profitPercent * 100).toFixed(2)}%`,
      'Next Level': fiboEval.nextLevel ?? 'N/A', 'Enabled Levels': config.fiboLevels.join(', '),
    });

    return {
      canPyramid: false, reason: fiboEval.reason, suggestedSize: 0,
      currentEntries, maxEntries: config.maxEntries,
      profitPercent, exposurePercent: 0, mode: 'fibonacci',
      fiboTriggerLevel: fiboEval.nextLevel,
    };
  }

  const scaleFactor = pyramidScaleFactor(config);
  const scaledSize = pyramidEntrySize(openExecutions, config);

  logPyramidDecision('APPROVED', symbol, direction, {
    Mode: 'fibonacci', 'Fibo Level': fiboEval.triggerLevel ?? '-',
    'Entry #': `${currentEntries + 1}/${config.maxEntries}`,
    'Avg Entry': avgEntryPrice.toFixed(4), 'Current Price': currentPrice.toFixed(4),
    'Profit %': `${(profitPercent * 100).toFixed(2)}%`,
    'Base Size': sixDecimals(calculateBaseSize(openExecutions)), 'Scale Factor': scaleFactor.toFixed(2),
    'Pyramid Size': sixDecimals(roundQuantity(scaledSize)),
    Leverage: config.leverage, 'Next Level': fiboEval.nextLevel ?? 'N/A',
  });

  logger.info({
    symbol, direction, fiboLevel: fiboEval.triggerLevel,
    entryNumber: currentEntries + 1,
    suggestedSize: roundQuantity(scaledSize),
    profitPercent: (profitPercent * 100).toFixed(2),
  }, '[Pyramiding] Fibonacci entry approved');

  return {
    canPyramid: true,
    reason: `Fibonacci ${fiboEval.triggerLevel} level triggered`,
    suggestedSize: roundQuantity(scaledSize),
    currentEntries,
    maxEntries: config.maxEntries,
    profitPercent,
    exposurePercent: 0,
    mode: 'fibonacci',
    fiboTriggerLevel: fiboEval.triggerLevel,
    fiboReachedLevels: fiboEval.reachedLevels,
    adjustedScaleFactor: scaleFactor,
  };
};
