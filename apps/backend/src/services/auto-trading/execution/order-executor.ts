import type { FibLevel, Kline, PositionSide, TradingSetup } from '@marketmind/types';
import type { PineStrategy } from '../../pine/types';
import { eq } from 'drizzle-orm';
import { db } from '../../../db';
import { wallets, type autoTradingConfig, type Wallet } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { toStoredPrice } from '../../../utils/stored-decimals';
import { isWalletActive } from '../../database/walletQueries';
import { claimAutomaticEntry } from '../../trading/automatic-entry-claims';
import type { WatcherLogBuffer } from '../watcher-batch-logger';
import type { ActiveWatcher } from '../types';
import { type FilterValidatorDeps, FilterValidator } from '../validation/filter-validator';
import {
  resolveConfig,
  resolveTpConfig,
  validateRiskReward,
  validateSetupFilters as validateSetupFiltersImpl,
  validateExecutionChecks,
} from '../validation/execution-validator';
import {
  calculateFibonacciTakeProfit,
  getAdxBasedFibonacciLevel,
} from '../validation/fibonacci-calculator';
import { getIntervalMs } from '../interval-ms';
import { isBeyondEntry } from '../validation/entry-levels';
import { createAndExecuteTrade } from './trade-record-manager';
import { executeLiveOrder, type LiveEntry } from './live-order-executor';
import { executePaperOrder } from './paper-order-executor';
import { priceWithSlippage } from './slippage';

const SYMBOL_CLOSED_TO_ENTRIES = 'Another automatic entry on the symbol is not settled';

interface TakeProfitRequest {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  tpConfig: ReturnType<typeof resolveTpConfig>;
  cycleKlines: Kline[];
  logBuffer: WatcherLogBuffer;
}

const priceText = (price: number | undefined): string | undefined => (price === undefined ? undefined : toStoredPrice(price));

const readTakeProfit = async (request: TakeProfitRequest): Promise<{ takeProfit: number | undefined } | 'BLOCKED'> => {
  const { setup, tpConfig, logBuffer } = request;
  const { tpCalculationMode, effectiveFibLevel, fibonacciTargetLevelLong, fibonacciTargetLevelShort } = tpConfig;

  logBuffer.log('>', 'TP calculation config', {
    tpCalculationMode,
    fibonacciTargetLevel: effectiveFibLevel,
    fibonacciTargetLevelLong,
    fibonacciTargetLevelShort,
    originalTP: priceText(setup.takeProfit),
  });

  return tpCalculationMode === 'fibonacci' ? readFibonacciTarget(request) : { takeProfit: setup.takeProfit };
};

const readFibonacciTarget = async ({ watcher, setup, tpConfig, cycleKlines, logBuffer }: TakeProfitRequest): Promise<{ takeProfit: number } | 'BLOCKED'> => {
  const { effectiveFibLevel, fibonacciSwingRange } = tpConfig;
  const { type: setupType, direction, entryPrice } = setup;
  const target = await calculateFibonacciTakeProfit(cycleKlines, entryPrice, direction, effectiveFibLevel, watcher.interval, fibonacciSwingRange);

  if (target === null) {
    logBuffer.addValidationCheck({ name: 'Trend Structure', passed: false, reason: 'No clear trend (ranging market)' });
    logBuffer.addRejection({ setupType, direction, reason: 'No clear trend structure (ranging market)', details: { klinesCount: cycleKlines.length, interval: watcher.interval, fibLevel: effectiveFibLevel } });
    logBuffer.completeSetupValidation('blocked', 'Ranging market');
    return 'BLOCKED';
  }

  if (!isBeyondEntry(setup, target)) {
    logBuffer.addValidationCheck({ name: 'Fibonacci Target', passed: false, value: target.toFixed(2), expected: direction === 'LONG' ? '> entry' : '< entry', reason: 'Target invalid for direction' });
    logBuffer.addRejection({ setupType, direction, reason: 'Fibonacci target invalid for direction', details: { fibTarget: toStoredPrice(target), entryPrice: toStoredPrice(entryPrice) } });
    logBuffer.completeSetupValidation('blocked', 'Fibonacci target invalid');
    return 'BLOCKED';
  }

  logBuffer.log('>', 'Using Fibonacci projection for take profit', {
    originalTP: priceText(setup.takeProfit),
    fibonacciTP: toStoredPrice(target),
    configLevel: effectiveFibLevel,
    direction,
  });
  return { takeProfit: target };
};

const readActiveWallet = async (walletId: string, logBuffer: WatcherLogBuffer): Promise<Wallet | null> => {
  const [wallet] = await db
    .select()
    .from(wallets)
    .where(eq(wallets.id, walletId))
    .limit(1);

  if (!wallet) {
    logBuffer.error('✗', 'Wallet not found', { walletId });
    return null;
  }

  if (!wallet.isActive) {
    logBuffer.warn('!', 'Wallet is inactive, entry skipped');
    return null;
  }

  return wallet;
};

type PassedChecks = NonNullable<Awaited<ReturnType<typeof validateExecutionChecks>>>;

const openTrade = async (
  trade: Omit<LiveEntry, 'dynamicSize' | 'executionId' | 'setupId'>,
  { dynamicSize, sameDirectionPositions, reachedFiboLevels }: PassedChecks,
  isLiveExecution: boolean,
): Promise<string | null> => {
  const { watcher, setup, effectiveTakeProfit, wallet, config, logBuffer } = trade;
  const executionId = await createAndExecuteTrade(
    watcher, setup, effectiveTakeProfit, wallet, config, dynamicSize,
    isLiveExecution, logBuffer, sameDirectionPositions,
    (tradeId, setupId) => executeLiveOrder({ ...trade, dynamicSize, executionId: tradeId, setupId }),
    async () => {
      if (!(await isWalletActive(watcher.walletId))) return null;
      return executePaperOrder({ watcher, setup, wallet, quantity: dynamicSize.quantity, expectedEntryWithSlippage: priceWithSlippage(setup) });
    },
    reachedFiboLevels
  );
  if (!executionId) {
    logBuffer.completeSetupValidation('blocked', 'No order was filled');
    return null;
  }

  logBuffer.completeSetupValidation('executed', undefined, {
    quantity: dynamicSize.quantity.toFixed(4),
    orderType: 'MARKET',
  });
  return executionId;
};

export interface OrderExecutorDeps extends FilterValidatorDeps {
  getCachedConfig: (walletId: string, userId?: string) => Promise<typeof autoTradingConfig.$inferSelect | null>;
  getWatcherStatus: (walletId: string) => { active: boolean; watchers: number };
}

export type EntryChoices = Partial<Pick<typeof autoTradingConfig.$inferSelect, 'positionSizePercent'>>;

export class OrderExecutor {
  private executingSetups = new Set<string>();
  private filterValidator: FilterValidator;

  constructor(private deps: OrderExecutorDeps) {
    this.filterValidator = new FilterValidator(deps);
  }

  async validateSetupFilters(
    watcher: ActiveWatcher,
    setup: TradingSetup,
    strategies: PineStrategy[],
    cycleKlines: Kline[],
    logBuffer: WatcherLogBuffer
  ): Promise<boolean> {
    return validateSetupFiltersImpl(
      this.deps, this.filterValidator, watcher, setup, strategies, cycleKlines, logBuffer
    );
  }

  async executeSetupSafe(
    watcher: ActiveWatcher,
    setup: TradingSetup,
    strategies: PineStrategy[],
    cycleKlines: Kline[],
    logBuffer: WatcherLogBuffer,
    choices: EntryChoices = {}
  ): Promise<string | null> {
    try {
      return await this.executeSetup(watcher, setup, strategies, cycleKlines, logBuffer, choices);
    } catch (error) {
      logBuffer.error('✗', 'Setup execution failed', {
        setup: setup.type,
        error: serializeError(error),
      });
      return null;
    }
  }

  async calculateFibonacciTakeProfit(
    klines: Kline[],
    _entryPrice: number,
    direction: PositionSide,
    fibonacciTargetLevel: FibLevel = '2',
    interval = '4h',
    swingRange: 'extended' | 'nearest' = 'nearest'
  ): Promise<number | null> {
    return calculateFibonacciTakeProfit(klines, _entryPrice, direction, fibonacciTargetLevel, interval, swingRange);
  }

  getIntervalMs(interval: string): number {
    return getIntervalMs(interval);
  }

  async getAdxBasedFibonacciLevel(klines: Kline[], direction: PositionSide): Promise<number> {
    return getAdxBasedFibonacciLevel(klines, direction);
  }

  validateRiskReward(
    setup: TradingSetup,
    effectiveTakeProfit: number | undefined,
    tpCalculationMode: string,
    config: typeof autoTradingConfig.$inferSelect | null,
    logBuffer: WatcherLogBuffer
  ): { valid: boolean } {
    return validateRiskReward(setup, effectiveTakeProfit, tpCalculationMode, config, logBuffer);
  }

  private async executeSetup(
    watcher: ActiveWatcher,
    setup: TradingSetup,
    strategies: PineStrategy[],
    cycleKlines: Kline[],
    logBuffer: WatcherLogBuffer,
    choices: EntryChoices
  ): Promise<string | null> {
    const executionLockKey = `${watcher.walletId}-${watcher.symbol}-${setup.type}`;

    if (this.executingSetups.has(executionLockKey)) {
      logBuffer.log('~', 'Setup execution already in progress, skipping duplicate', {
        type: setup.type,
        symbol: watcher.symbol,
        lockKey: executionLockKey,
      });
      return null;
    }

    this.executingSetups.add(executionLockKey);

    try {
      return await this.executeSetupInternal(watcher, setup, strategies, cycleKlines, logBuffer, choices);
    } finally {
      this.executingSetups.delete(executionLockKey);
    }
  }

  private async executeSetupInternal(
    watcher: ActiveWatcher,
    setup: TradingSetup,
    strategies: PineStrategy[],
    cycleKlines: Kline[],
    logBuffer: WatcherLogBuffer,
    choices: EntryChoices
  ): Promise<string | null> {
    const { type, direction, entryPrice, stopLoss, takeProfit, confidence, riskRewardRatio } = setup;
    logBuffer.log('>', 'Attempting to execute setup', { type, direction, entryPrice });
    logBuffer.startSetupValidation({ type, direction, entryPrice, stopLoss, takeProfit, confidence, riskReward: riskRewardRatio });

    const storedConfig = await resolveConfig(this.deps, watcher);
    const config = storedConfig && { ...storedConfig, ...choices };
    const tpConfig = resolveTpConfig(config, direction);

    const target = await readTakeProfit({ watcher, setup, tpConfig, cycleKlines, logBuffer });
    if (target === 'BLOCKED') return null;

    const rrValidation = validateRiskReward(setup, target.takeProfit, tpConfig.tpCalculationMode, config, logBuffer);
    if (!rrValidation.valid) return null;

    let releaseEntry: (() => void) | null = null;

    try {
      if (!config?.isEnabled) {
        logBuffer.warn('!', 'Auto-trading disabled during execution');
        return null;
      }

      const wallet = await readActiveWallet(watcher.walletId, logBuffer);
      if (!wallet) return null;

      const isLiveExecution = wallet.walletType === 'live' || wallet.walletType === 'testnet';
      if (isLiveExecution) {
        releaseEntry = claimAutomaticEntry(watcher);
        if (!releaseEntry) {
          logBuffer.addRejection({ setupType: type, direction, reason: SYMBOL_CLOSED_TO_ENTRIES });
          logBuffer.completeSetupValidation('blocked', SYMBOL_CLOSED_TO_ENTRIES);
          return null;
        }
      }

      const checks = await validateExecutionChecks(
        watcher, setup, config, cycleKlines, strategies, this.filterValidator,
        this.deps.getWatcherStatus, parseFloat(wallet.currentBalance ?? '0'), logBuffer, storedConfig ?? config
      );

      if (!checks) return null;

      try {
        return await openTrade({ watcher, setup, effectiveTakeProfit: target.takeProfit, wallet, config, logBuffer }, checks, isLiveExecution);
      } finally {
        checks.release();
      }
    } catch (error) {
      logBuffer.error('✗', 'Error executing setup', {
        type,
        error: serializeError(error),
      });
      logBuffer.completeSetupValidation('failed', 'Execution error');
      return null;
    } finally {
      releaseEntry?.();
    }
  }
}
