import { calculateDynamicExposure, roundQuantity } from '@marketmind/risk';
import type { Kline, MarketType, PositionSide } from '@marketmind/types';
import type { AutoTradingConfig, TradeExecution } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import type { FiboLevel } from './fibonacci-pyramid-evaluator';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';

import {
    calculateBaseSize,
    calculateInitialPositionSize,
    calculateTotalExposure,
    calculateWeightedAvgPrice,
    countEntries,
    DEFAULT_PYRAMIDING_CONFIG,
    logPyramidDecision,
    newestEntry,
    refusePyramid,
    type PyramidConfig,
    type PyramidEvaluation,
} from './pyramid-calculations';
import {
    evaluateDynamicPyramid,
    evaluateFibonacciPyramid,
    type PyramidCheck,
} from './pyramid-mode-evaluators';
import { profitPercentOf, sixDecimals } from './pyramid-math';
import { pyramidEntrySize, pyramidScaleFactor } from './pyramid-entry-size';
import { openEntriesOfPosition, openTradesOfWallet } from './open-entries';
import { positionMonitorService } from '../position-monitor';

interface RobotEntryTarget {
  userId: string;
  walletId: string;
  symbol: string;
  direction: PositionSide;
  config: AutoTradingConfig;
}

export interface PositionSizeRequest extends RobotEntryTarget {
  walletBalance: number;
  entryPrice: number;
  activeWatchersCount?: number;
  marketType?: MarketType;
}

export interface PyramidRequest extends RobotEntryTarget {
  currentPrice: number;
  klines: Kline[];
  stopLoss: number | null;
}

const distanceFromNewestEntry = (openEntries: TradeExecution[], currentPrice: number): number => {
  const newest = newestEntry(openEntries);
  if (!newest) return Infinity;
  const lastEntryPrice = parseFloat(newest.lastEntryPrice ?? newest.entryPrice);
  return Math.abs(currentPrice - lastEntryPrice) / lastEntryPrice;
};

const readCurrentPrice = async (symbol: string, marketType: MarketType): Promise<number | null> => {
  try {
    return await positionMonitorService.getCurrentPrice(symbol, marketType);
  } catch (error) {
    logger.warn({ symbol, marketType, error: serializeError(error) }, 'Failed to get current price for pyramiding, using entry price');
    return null;
  }
};

export class PyramidingService {
  private config: PyramidConfig;

  constructor(config?: Partial<PyramidConfig>) {
    this.config = { ...DEFAULT_PYRAMIDING_CONFIG, ...config };
  }

  updateConfig(config: Partial<PyramidConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): PyramidConfig {
    return { ...this.config };
  }

  async evaluatePyramid({ userId, walletId, symbol, direction, currentPrice, config }: PyramidCheck): Promise<PyramidEvaluation> {
    const pyramidConfig = { ...this.config, ...config };
    const { maxEntries, profitThreshold, minDistance } = pyramidConfig;
    const openEntries = await openEntriesOfPosition({ userId, walletId, symbol, direction });
    if (openEntries.length === 0) return refusePyramid({ reason: 'No existing position to pyramid into', maxEntries });

    const currentEntries = countEntries(openEntries);
    if (currentEntries >= maxEntries) {
      logger.trace({ symbol, direction, currentEntries, maxEntries }, '[Pyramiding] Rejected: maximum entries reached');
      return refusePyramid({ reason: `Maximum entries reached (${maxEntries})`, currentEntries, maxEntries });
    }

    const avgEntryPrice = calculateWeightedAvgPrice(openEntries);
    const profitPercent = profitPercentOf(direction, avgEntryPrice, currentPrice);
    if (profitPercent < profitThreshold) {
      const currentProfit = (profitPercent * 100).toFixed(2);
      const requiredProfit = (profitThreshold * 100).toFixed(2);
      logger.trace({ symbol, direction, currentProfit, requiredProfit }, '[Pyramiding] Rejected: insufficient profit');
      return refusePyramid({
        reason: `Position not in sufficient profit (${currentProfit}% < ${requiredProfit}%)`, currentEntries, maxEntries, profitPercent,
      });
    }

    const distanceFromLast = distanceFromNewestEntry(openEntries, currentPrice);
    if (distanceFromLast < minDistance) {
      return refusePyramid({
        reason: `Too close to last entry (${(distanceFromLast * 100).toFixed(2)}% < ${(minDistance * 100).toFixed(2)}%)`, currentEntries, maxEntries, profitPercent,
      });
    }

    const suggestedSize = roundQuantity(pyramidEntrySize(openEntries, pyramidConfig));
    logPyramidDecision('APPROVED', symbol, direction, {
      Mode: 'static',
      'Entry #': `${currentEntries + 1}/${maxEntries}`,
      'Avg Entry': avgEntryPrice.toFixed(4),
      'Current Price': currentPrice.toFixed(4),
      'Profit %': `${(profitPercent * 100).toFixed(2)}%`,
      'Base Size': sixDecimals(calculateBaseSize(openEntries)),
      'Scale Factor': pyramidScaleFactor(pyramidConfig).toFixed(2),
      'Pyramid Size': sixDecimals(suggestedSize),
    });
    logger.info({
      symbol, direction,
      entryNumber: currentEntries + 1,
      suggestedSize,
      profitPercent: (profitPercent * 100).toFixed(2),
      avgEntryPrice: sixDecimals(avgEntryPrice),
      currentPrice,
    }, '[Pyramiding] Entry approved');

    return { canPyramid: true, reason: 'Position eligible for pyramid entry', suggestedSize, currentEntries, maxEntries, profitPercent, exposurePercent: 0 };
  }

  async calculateDynamicPositionSize({
    userId,
    walletId,
    symbol,
    direction,
    config: tradingConfig,
    walletBalance,
    entryPrice,
    activeWatchersCount,
    marketType = 'FUTURES',
  }: PositionSizeRequest): Promise<{ quantity: number; sizePercent: number; reason: string }> {
    const openExecutions = await openEntriesOfPosition({ userId, walletId, symbol, direction });
    const allOpenPositions = await openTradesOfWallet({ userId, walletId });

    const { exposurePerWatcher: maxPositionSizePercent, maxTotalExposure } = calculateDynamicExposure(walletBalance, {
      positionSizePercent: parseFloat(tradingConfig.positionSizePercent),
      maxPositionSizePercent: parseFloat(tradingConfig.maxPositionSize),
      maxConcurrentPositions: tradingConfig.maxConcurrentPositions,
    });

    const totalWalletExposure = calculateTotalExposure(allOpenPositions);
    const remainingBalance = Math.max(0, walletBalance - totalWalletExposure);

    if (openExecutions.length === 0) {
      return calculateInitialPositionSize({
        symbol, marketType, walletBalance, entryPrice, maxPositionSizePercent, remainingBalance, totalWalletExposure, activeWatchersCount,
      });
    }

    const currentExposure = calculateTotalExposure(openExecutions);
    const remainingCapacity = maxTotalExposure - currentExposure;

    if (remainingCapacity <= 0) {
      logger.info({
        symbol, direction,
        currentExposure: currentExposure.toFixed(2),
        maxExposure: maxTotalExposure.toFixed(2),
      }, '[Pyramiding] Maximum exposure reached');
      return { quantity: 0, sizePercent: 0, reason: 'Maximum exposure reached' };
    }

    const avgEntryPrice = calculateWeightedAvgPrice(openExecutions);
    const currentPrice = await readCurrentPrice(symbol, marketType) ?? entryPrice;
    const profitPercent = profitPercentOf(direction, avgEntryPrice, currentPrice);

    const pyramidConfig = this.buildPyramidConfigFromDb(tradingConfig);

    if (profitPercent < pyramidConfig.profitThreshold) {
      return {
        quantity: 0, sizePercent: 0,
        reason: `Position not in profit (${(profitPercent * 100).toFixed(2)}%), waiting for ${(pyramidConfig.profitThreshold * 100).toFixed(1)}%`,
      };
    }

    const pyramidValue = pyramidEntrySize(openExecutions, pyramidConfig) * entryPrice;
    const maxPyramidValue = Math.min(pyramidValue, remainingCapacity);
    const finalQuantity = maxPyramidValue / entryPrice;
    const roundedFinalQuantity = roundQuantity(finalQuantity);

    const minNotionalFilter = getMinNotionalFilterService();
    const pyramidValidation = await minNotionalFilter.validateQuantityAgainstMinQty(
      symbol, roundedFinalQuantity, entryPrice, marketType
    );

    if (!pyramidValidation.isValid) {
      logger.warn({
        symbol, quantity: roundedFinalQuantity, entryPrice,
        minQty: pyramidValidation.minQty,
        pyramidEntry: countEntries(openExecutions) + 1,
      }, `[Pyramiding] ${pyramidValidation.reason}`);
      return { quantity: 0, sizePercent: 0, reason: pyramidValidation.reason ?? 'Pyramid quantity below minimum' };
    }

    const sizePercent = (maxPyramidValue / walletBalance) * 100;

    return {
      quantity: roundedFinalQuantity,
      sizePercent,
      reason: `Pyramid entry #${countEntries(openExecutions) + 1}: ${sizePercent.toFixed(1)}% (profit: ${(profitPercent * 100).toFixed(2)}%)`,
    };
  }

  async evaluatePyramidByMode({
    userId,
    walletId,
    symbol,
    direction,
    config: tradingConfig,
    currentPrice,
    klines,
    stopLoss,
  }: PyramidRequest): Promise<PyramidEvaluation> {
    const pyramidConfig = this.buildPyramidConfigFromDb(tradingConfig);

    if (!tradingConfig.pyramidingEnabled) {
      return { ...refusePyramid({ reason: 'Pyramiding is disabled', maxEntries: pyramidConfig.maxEntries }), mode: pyramidConfig.mode };
    }

    switch (pyramidConfig.mode) {
      case 'dynamic':
        return evaluateDynamicPyramid({
          evaluateStatic: (check) => this.evaluatePyramid(check),
          userId,
          walletId,
          symbol,
          direction,
          currentPrice,
          klines,
          config: pyramidConfig,
        });
      case 'fibonacci':
        return evaluateFibonacciPyramid({ userId, walletId, symbol, direction, currentPrice, stopLoss, config: pyramidConfig });
      default:
        return this.evaluatePyramid({ userId, walletId, symbol, direction, currentPrice, config: pyramidConfig });
    }
  }

  buildPyramidConfigFromDb(tradingConfig: AutoTradingConfig): PyramidConfig {
    let fiboLevels: FiboLevel[] = ['1', '1.272', '1.618'];
    try {
      if (tradingConfig.pyramidFiboLevels) {
        const parsed: unknown = JSON.parse(tradingConfig.pyramidFiboLevels);
        if (Array.isArray(parsed)) {
          fiboLevels = parsed as FiboLevel[];
        }
      }
    } catch {
      logger.warn('Failed to parse pyramidFiboLevels, using defaults');
    }

    return {
      profitThreshold: parseFloat(tradingConfig.pyramidProfitThreshold),
      minDistance: parseFloat(tradingConfig.pyramidMinDistance),
      maxEntries: tradingConfig.maxPyramidEntries,
      scaleFactor: parseFloat(tradingConfig.pyramidScaleFactor),
      mode: tradingConfig.pyramidingMode,
      useAtr: tradingConfig.pyramidUseAtr,
      useAdx: tradingConfig.pyramidUseAdx,
      useRsi: tradingConfig.pyramidUseRsi,
      adxThreshold: tradingConfig.pyramidAdxThreshold,
      rsiLowerBound: tradingConfig.pyramidRsiLowerBound,
      rsiUpperBound: tradingConfig.pyramidRsiUpperBound,
      fiboLevels,
      leverage: tradingConfig.leverage ?? 1,
      leverageAware: tradingConfig.leverageAwarePyramid,
    };
  }
}

export const pyramidingService = new PyramidingService();

export {
  calculateWeightedAvgPrice,
  calculateTotalExposure,
  calculateBaseSize,
  DEFAULT_PYRAMIDING_CONFIG,
} from './pyramid-calculations';
export type { ExecutionLike, PyramidEvaluation, PyramidConfig } from './pyramid-calculations';
