import { serializeError } from '../../utils/errors';
import {
  calculateDynamicExposure,
  calculateMaxDailyLoss,
  calculateMaxPositionValue,
  calculatePositionExposure,
  calculateRiskToStop,
  canOpenNewPosition,
  hasReachedDailyLoss,
  hasReachedMaxPositions,
  type ExposureInfo,
  type RiskValidationResult,
  type DailyPnLInfo,
} from '@marketmind/risk';
import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { RISK_MANAGER } from '../../constants';
import { db } from '../../db';
import type { AutoTradingConfig, TradeExecution, Wallet } from '../../db/schema';
import { tradeExecutions, wallets } from '../../db/schema';
import { readDailyResult } from './daily-result';
import { getWalletDrawdownPercent } from '../income-events';
import { logger } from '../../logging/logger';
import { walletLockService } from '../wallets/wallet-lock';
import { getWebSocketService } from '../websocket';

interface DbPositionLike {
  entryPrice: string;
  quantity: string;
}

const mapDbPositionsToNumeric = (positions: DbPositionLike[]) =>
  positions.map((p) => ({
    entryPrice: parseFloat(p.entryPrice),
    quantity: parseFloat(p.quantity),
  }));

interface NewEntry {
  side: PositionSide;
  entryPrice: number;
  quantity: number;
  stopLoss?: number;
  addsToExecutionId?: string;
}

export interface EntryValidation {
  walletId: string;
  config: AutoTradingConfig;
  entry: NewEntry;
}

interface StopRiskValidation {
  walletBalance: number;
  entry: NewEntry;
  mergedWith: TradeExecution[];
  remainingStop: string | number | null | undefined;
  maxRiskPercent: number;
}

const DAILY_LIMIT_OF_BALANCE = 0.05;

interface EntryOfWallet {
  wallet: Wallet;
  config: AutoTradingConfig;
  entry: NewEntry;
  openPositions: TradeExecution[];
}

interface DailyLossValidation extends EntryOfWallet {
  remainingStop: StopRiskValidation['remainingStop'];
}

const balanceOf = ({ currentBalance }: Wallet): number => parseFloat(currentBalance ?? '0');

const maxTotalExposureOf = ({ wallet, config }: EntryOfWallet, maxPositionSize: number): number => {
  const walletBalance = balanceOf(wallet);
  const leverage = config.leverage ?? 1;
  const { maxTotalExposure: dynamicMaxExposure } = calculateDynamicExposure(
    walletBalance,
    {
      positionSizePercent: parseFloat(config.positionSizePercent),
      maxPositionSizePercent: maxPositionSize,
      maxConcurrentPositions: config.maxConcurrentPositions,
    }
  );

  const globalExposureLimit = (walletBalance * parseFloat(config.maxGlobalExposurePercent)) / 100;
  const leveragedMaxExposure = leverage > 1 ? walletBalance * leverage : globalExposureLimit;
  return Math.min(dynamicMaxExposure, globalExposureLimit, leveragedMaxExposure);
};

const validateEntryExposure = (request: EntryOfWallet & { mergedWith: TradeExecution[] }): RiskValidationResult => {
  const { wallet, config, entry, openPositions, mergedWith } = request;
  const leverage = config.leverage ?? 1;
  const entryValue = entry.quantity * entry.entryPrice;
  const maxPositionSize = parseFloat(config.maxPositionSize);
  const maxPositionValue = calculateMaxPositionValue(balanceOf(wallet), maxPositionSize);
  const positionValue = calculatePositionExposure(mapDbPositionsToNumeric(mergedWith)) + entryValue;

  if (positionValue > maxPositionValue) {
    return {
      isValid: false,
      reason: `Position size exceeds maximum allowed (${maxPositionValue.toFixed(2)} ${wallet.currency})`,
      details: {
        currentExposure: positionValue,
        maxExposure: maxPositionValue,
      },
    };
  }

  const currentExposure = calculatePositionExposure(mapDbPositionsToNumeric(openPositions));
  const maxTotalExposure = maxTotalExposureOf(request, maxPositionSize);
  if (canOpenNewPosition(currentExposure, entryValue, maxTotalExposure).allowed) return { isValid: true };

  const leverageInfo = leverage > 1 ? ` with ${leverage}x leverage` : '';
  return {
    isValid: false,
    reason: `Total exposure would exceed maximum (${maxTotalExposure.toFixed(2)} ${wallet.currency}${leverageInfo})`,
    details: {
      currentExposure: currentExposure + entryValue,
      maxExposure: maxTotalExposure,
    },
  };
};

export class RiskManagerService {
  async validateNewPositionLocked(validation: EntryValidation): Promise<RiskValidationResult> {
    const release = await walletLockService.acquire(validation.walletId);
    try {
      return await this.validateNewPosition(validation);
    } finally {
      release();
    }
  }

  async validateNewPosition(validation: EntryValidation): Promise<RiskValidationResult> {
    const { walletId } = validation;
    try {
      const [wallet] = await db
        .select()
        .from(wallets)
        .where(eq(wallets.id, walletId))
        .limit(1);

      if (!wallet) {
        return {
          isValid: false,
          reason: 'Wallet not found',
        };
      }

      return await this.validateEntryOfWallet(wallet, validation, await this.getOpenPositions(walletId));
    } catch (error) {
      logger.error({
        walletId,
        error: serializeError(error),
      }, 'Error validating new position');
      return {
        isValid: false,
        reason: 'Error validating position',
      };
    }
  }

  private async validateEntryOfWallet(wallet: Wallet, { config, entry }: EntryValidation, openPositions: TradeExecution[]): Promise<RiskValidationResult> {
    const positionAddedTo = openPositions.find(({ id }) => id === entry.addsToExecutionId);
    if (entry.addsToExecutionId && !positionAddedTo) return { isValid: false, reason: 'The position to add to is no longer open' };

    const mergedWith = positionAddedTo
      ? openPositions.filter(({ symbol, side }) => symbol === positionAddedTo.symbol && side === positionAddedTo.side)
      : [];
    const { maxConcurrentPositions } = config;

    if (hasReachedMaxPositions({ openPositions: openPositions.length, maxConcurrentPositions, isAdd: positionAddedTo !== undefined })) {
      return {
        isValid: false,
        reason: `Maximum concurrent positions reached (${maxConcurrentPositions})`,
        details: {
          openPositions: openPositions.length,
          maxPositions: maxConcurrentPositions,
        },
      };
    }

    const exposureResult = validateEntryExposure({ wallet, config, entry, openPositions, mergedWith });
    if (!exposureResult.isValid) return exposureResult;

    const remainingStop = positionAddedTo ? positionAddedTo.stopLoss : entry.stopLoss;
    const dailyLossResult = await this.validateDailyLoss({ wallet, config, entry, openPositions, remainingStop });
    if (!dailyLossResult.isValid) return dailyLossResult;

    if (config.maxDrawdownEnabled) {
      const maxDrawdownPercent = parseFloat(config.maxDrawdownPercent ?? '15');
      const drawdownResult = await this.validateDrawdownForNewPosition(wallet, maxDrawdownPercent);
      if (!drawdownResult.isValid) return drawdownResult;
    }

    if (!config.maxRiskPerStopEnabled) return { isValid: true };

    return this.validateStopRisk({
      walletBalance: balanceOf(wallet),
      entry,
      mergedWith,
      remainingStop,
      maxRiskPercent: parseFloat(config.maxRiskPerStopPercent ?? '2'),
    });
  }

  private async validateDailyLoss({ wallet, config, entry, openPositions, remainingStop }: DailyLossValidation): Promise<RiskValidationResult> {
    const dailyPnL = await readDailyResult({ walletId: wallet.id, openPositions });
    const maxDailyLoss = calculateMaxDailyLoss(balanceOf(wallet), parseFloat(config.dailyLossLimit));
    const newTradeRisk = remainingStop
      ? calculateRiskToStop({ side: entry.side, positions: [{ entryPrice: entry.entryPrice, quantity: entry.quantity, stopLoss: Number(remainingStop) }] })
      : 0;

    if (!hasReachedDailyLoss({ dailyPnl: dailyPnL, maxDailyLoss, newTradeRisk })) return { isValid: true };

    return {
      isValid: false,
      reason: `Daily loss limit reached (-${maxDailyLoss.toFixed(2)} ${wallet.currency})`,
      details: {
        dailyPnL,
        dailyLimit: -maxDailyLoss,
      },
    };
  }

  async getCurrentExposure(walletId: string): Promise<ExposureInfo> {
    try {
      const [wallet] = await db
        .select()
        .from(wallets)
        .where(eq(wallets.id, walletId))
        .limit(1);

      if (!wallet) {
        return {
          totalValue: 0,
          maxAllowed: 0,
          utilizationPercent: 0,
          openPositionsCount: 0,
        };
      }

      const openPositions = await this.getOpenPositions(walletId);
      const totalValue = calculatePositionExposure(mapDbPositionsToNumeric(openPositions));
      const walletBalance = parseFloat(wallet.currentBalance ?? '0');

      const maxAllowed = walletBalance * (RISK_MANAGER.MAX_EXPOSURE_PERCENT / 100);

      return {
        totalValue,
        maxAllowed,
        utilizationPercent: maxAllowed > 0 ? (totalValue / maxAllowed) * 100 : 0,
        openPositionsCount: openPositions.length,
      };
    } catch (error) {
      logger.error({
        walletId,
        error: serializeError(error),
      }, 'Error getting current exposure');
      return {
        totalValue: 0,
        maxAllowed: 0,
        utilizationPercent: 0,
        openPositionsCount: 0,
      };
    }
  }

  async getDailyPnL(walletId: string): Promise<DailyPnLInfo> {
    try {
      const [wallet] = await db
        .select()
        .from(wallets)
        .where(eq(wallets.id, walletId))
        .limit(1);

      if (!wallet) {
        return {
          pnl: 0,
          limit: 0,
          percentUsed: 0,
        };
      }

      const dailyPnL = await readDailyResult({ walletId, openPositions: await this.getOpenPositions(walletId) });
      const walletBalance = parseFloat(wallet.currentBalance ?? '0');
      const limit = walletBalance * DAILY_LIMIT_OF_BALANCE;

      return {
        pnl: dailyPnL,
        limit: -limit,
        percentUsed: limit > 0 ? Math.abs(dailyPnL / limit) * 100 : 0,
      };
    } catch (error) {
      logger.error({
        walletId,
        error: serializeError(error),
      }, 'Error getting daily PnL');
      return {
        pnl: 0,
        limit: 0,
        percentUsed: 0,
      };
    }
  }

  private async getOpenPositions(walletId: string) {
    return db
      .select()
      .from(tradeExecutions)
      .where(
        and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open'))
      );
  }

  async checkDrawdown(wallet: Wallet, maxDrawdownPercent: number): Promise<{
    currentDrawdown: number;
    maxDrawdown: number;
    isExceeded: boolean;
  }> {
    const currentDrawdown = await getWalletDrawdownPercent(wallet);
    return { currentDrawdown, maxDrawdown: maxDrawdownPercent, isExceeded: currentDrawdown > maxDrawdownPercent };
  }

  async validateDrawdownForNewPosition(wallet: Wallet, maxDrawdownPercent: number): Promise<RiskValidationResult> {
    const walletId = wallet.id;
    const drawdownCheck = await this.checkDrawdown(wallet, maxDrawdownPercent);

    if (drawdownCheck.isExceeded) {
      const wsService = getWebSocketService();
      if (wsService) {
        wsService.emitRiskAlert(walletId, {
          type: 'MAX_DRAWDOWN',
          level: 'critical',
          message: `Max drawdown exceeded: ${drawdownCheck.currentDrawdown.toFixed(2)}% (limit: ${maxDrawdownPercent}%)`,
          data: {
            currentDrawdown: drawdownCheck.currentDrawdown,
            maxDrawdown: maxDrawdownPercent,
          },
          timestamp: Date.now(),
        });
      }

      logger.warn(
        {
          walletId,
          currentDrawdown: drawdownCheck.currentDrawdown.toFixed(2),
          maxDrawdown: maxDrawdownPercent,
        },
        '[RiskManager] Max drawdown exceeded - blocking new positions'
      );

      return {
        isValid: false,
        reason: `Maximum drawdown limit exceeded (${drawdownCheck.currentDrawdown.toFixed(2)}% > ${maxDrawdownPercent}%)`,
        details: {
          currentExposure: drawdownCheck.currentDrawdown,
          maxExposure: maxDrawdownPercent,
        },
      };
    }

    return { isValid: true };
  }

  validateStopRisk({ walletBalance, entry, mergedWith, remainingStop, maxRiskPercent }: StopRiskValidation): RiskValidationResult {
    if (!remainingStop && mergedWith.length === 0) return { isValid: true };

    const merged = [...mergedWith, { entryPrice: entry.entryPrice, quantity: entry.quantity, stopLoss: remainingStop }];
    if (merged.some(({ stopLoss }) => !stopLoss)) {
      return { isValid: false, reason: 'The position to add to has no stop loss' };
    }

    const stopRiskAmount = calculateRiskToStop({
      side: entry.side,
      positions: merged.map(({ entryPrice, quantity, stopLoss }) => ({
        entryPrice: Number(entryPrice),
        quantity: Number(quantity),
        stopLoss: Number(stopLoss),
      })),
    });
    const stopRiskPercent = (stopRiskAmount / walletBalance) * 100;

    if (stopRiskPercent > maxRiskPercent) {
      return {
        isValid: false,
        reason: `Stop risk (${stopRiskPercent.toFixed(2)}%) exceeds max allowed (${maxRiskPercent}%)`,
        details: { currentExposure: stopRiskPercent, maxExposure: maxRiskPercent },
      };
    }
    return { isValid: true };
  }

  validateOrderSize(
    walletBalance: number,
    orderValue: number,
    maxPositionSizePercent: number
  ): Promise<RiskValidationResult> {
    return Promise.resolve(this.compareOrderSize(walletBalance, orderValue, maxPositionSizePercent));
  }

  private compareOrderSize(walletBalance: number, orderValue: number, maxPositionSizePercent: number): RiskValidationResult {
    const maxAllowed = (walletBalance * maxPositionSizePercent) / 100;

    if (orderValue > maxAllowed) {
      return {
        isValid: false,
        reason: `Order size ${orderValue.toFixed(2)} exceeds maximum ${maxAllowed.toFixed(2)}`,
      };
    }

    return { isValid: true };
  }
}

export const riskManagerService = new RiskManagerService();
