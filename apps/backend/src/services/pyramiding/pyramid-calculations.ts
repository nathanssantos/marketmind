import { roundQuantity } from '@marketmind/risk';
import type { MarketType } from '@marketmind/types';
import type { FiboLevel } from './fibonacci-pyramid-evaluator';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';

export interface ExecutionLike {
  entryPrice: string;
  quantity: string;
  side?: string | null;
  openedAt: Date;
  stopLoss?: string | null;
  entryCount?: number | null;
  firstEntryQuantity?: string | null;
  lastEntryPrice?: string | null;
}

export interface PyramidEvaluation {
  canPyramid: boolean;
  reason: string;
  suggestedSize: number;
  currentEntries: number;
  maxEntries: number;
  profitPercent: number;
  exposurePercent: number;
  adxValue?: number | null;
  mode?: 'static' | 'dynamic' | 'fibonacci';
  adjustedScaleFactor?: number;
  adjustedMinDistance?: number;
  fiboTriggerLevel?: string | null;
  fiboReachedLevels?: FiboLevel[];
}

export interface PyramidConfig {
  profitThreshold: number;
  minDistance: number;
  maxEntries: number;
  scaleFactor: number;
  mode: 'static' | 'dynamic' | 'fibonacci';
  useAtr: boolean;
  useAdx: boolean;
  useRsi: boolean;
  adxThreshold: number;
  rsiLowerBound: number;
  rsiUpperBound: number;
  fiboLevels: FiboLevel[];
  leverage: number;
  leverageAware: boolean;
}

export const DEFAULT_PYRAMIDING_CONFIG: PyramidConfig = {
  profitThreshold: 0.01,
  minDistance: 0.005,
  maxEntries: 5,
  scaleFactor: 0.8,
  mode: 'static',
  useAtr: true,
  useAdx: true,
  useRsi: false,
  adxThreshold: 25,
  rsiLowerBound: 40,
  rsiUpperBound: 60,
  fiboLevels: ['1', '1.272', '1.618'],
  leverage: 1,
  leverageAware: true,
};

type PyramidRefusal = Pick<PyramidEvaluation, 'reason' | 'maxEntries'> & Partial<Pick<PyramidEvaluation, 'currentEntries' | 'profitPercent'>>;

export const refusePyramid = ({ reason, maxEntries, currentEntries = 0, profitPercent = 0 }: PyramidRefusal): PyramidEvaluation => ({
  canPyramid: false,
  reason,
  suggestedSize: 0,
  currentEntries,
  maxEntries,
  profitPercent,
  exposurePercent: 0,
});

export const calculateWeightedAvgPrice = (executions: ExecutionLike[]): number => {
  let totalValue = 0;
  let totalQuantity = 0;

  for (const exec of executions) {
    const price = parseFloat(exec.entryPrice);
    const qty = parseFloat(exec.quantity);
    totalValue += price * qty;
    totalQuantity += qty;
  }

  return totalQuantity > 0 ? totalValue / totalQuantity : 0;
};

export const calculateTotalExposure = (executions: ExecutionLike[]): number => {
  return executions.reduce((sum, exec) => {
    const price = parseFloat(exec.entryPrice);
    const qty = parseFloat(exec.quantity);
    return sum + price * qty;
  }, 0);
};

export const oldestEntry = <T extends ExecutionLike>(executions: T[]): T | undefined =>
  [...executions].sort((a, b) => new Date(a.openedAt).getTime() - new Date(b.openedAt).getTime())[0];

export const newestEntry = <T extends ExecutionLike>(executions: T[]): T | undefined =>
  [...executions].sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime())[0];

export const countEntries = (executions: ExecutionLike[]): number =>
  executions.reduce((entries, { entryCount }) => entries + (entryCount ?? 1), 0);

export const calculateBaseSize = (executions: ExecutionLike[]): number => {
  const first = oldestEntry(executions);
  if (!first) return 0;
  const openQuantity = parseFloat(first.quantity);
  return first.firstEntryQuantity ? Math.min(parseFloat(first.firstEntryQuantity), openQuantity) : openQuantity;
};

export const logPyramidDecision = (
  action: 'EVALUATE' | 'APPROVED' | 'REJECTED',
  symbol: string,
  direction: string,
  data: Record<string, string | number | null | undefined>
): void => {
  const fields = Object.entries(data)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${value}`)
    .join(' · ');

  logger.info(`[Pyramid] ${action.toLowerCase()} · ${symbol} ${direction} · ${fields}`);
};

interface InitialPositionRequest {
  symbol: string;
  marketType?: MarketType;
  walletBalance: number;
  entryPrice: number;
  maxPositionSizePercent: number;
  remainingBalance: number;
  totalWalletExposure: number;
  activeWatchersCount?: number;
}

export const calculateInitialPositionSize = async ({
  symbol,
  marketType = 'FUTURES',
  walletBalance,
  entryPrice,
  maxPositionSizePercent,
  remainingBalance,
  totalWalletExposure,
  activeWatchersCount,
}: InitialPositionRequest): Promise<{ quantity: number; sizePercent: number; reason: string }> => {
  const wantedValue = (walletBalance * maxPositionSizePercent) / 100;
  const positionValue = Math.min(wantedValue, remainingBalance);
  if (positionValue <= 0) {
    return { quantity: 0, sizePercent: 0, reason: 'No remaining balance available (100% exposure reached)' };
  }
  if (positionValue < wantedValue) {
    logger.info({
      originalValue: wantedValue.toFixed(2),
      adjustedValue: remainingBalance.toFixed(2),
      totalExposure: totalWalletExposure.toFixed(2),
    }, 'Adjusted position value to use remaining balance');
  }

  const quantity = roundQuantity(positionValue / entryPrice);

  const minNotionalFilter = getMinNotionalFilterService();
  const minQtyValidation = await minNotionalFilter.validateQuantityAgainstMinQty(
    symbol, quantity, entryPrice, marketType
  );

  if (!minQtyValidation.isValid) {
    logger.warn({
      symbol, quantity, entryPrice,
      minQty: minQtyValidation.minQty,
      minValue: minQtyValidation.minValue,
      positionValue, activeWatchersCount,
    }, `[Pyramiding] ${minQtyValidation.reason}`);
    return { quantity: 0, sizePercent: 0, reason: minQtyValidation.reason ?? 'Quantity below minimum' };
  }

  const sizePercent = ((quantity * entryPrice) / walletBalance) * 100;
  const limitedBy = activeWatchersCount ? `${activeWatchersCount} watchers` : 'config limit';

  return {
    quantity,
    sizePercent,
    reason: `Initial entry: ${sizePercent.toFixed(1)}% position (${limitedBy})`,
  };
};
