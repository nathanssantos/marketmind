import { checkEntryLevels } from '@marketmind/risk';
import { TIME_MS, type Kline, type PositionSide, type TradingSetup } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../../db';
import { type autoTradingConfig, tradeExecutions, type TradeExecution, tradingProfiles } from '../../../db/schema';
import { applyProfileOverrides, type EffectiveAutoTradingConfig } from '../profile-applicator';
import { isDirectionAllowed, isSideAllowedOnMarket } from '../../../utils/trading-validation';
import { type CooldownCheck, cooldownService } from '../cooldown';
import type { FiboLevel } from '../../pyramiding/fibonacci-pyramid-evaluator';
import { pyramidingService } from '../../pyramiding/pyramiding';
import { riskManagerService } from '../../executions/risk-manager';
import { walletLockService } from '../../wallets/wallet-lock';
import { buildFilterConfigFromDb } from '../../filters/filter-registry';
import type { FilterValidator, FilterValidatorConfig, FilterValidatorDeps } from './filter-validator';
import type { WatcherLogBuffer } from '../watcher-batch-logger';
import type { ActiveWatcher } from '../types';
import { isBeyondEntry, minRewardToRiskOf } from './entry-levels';
import { calculateFibonacciTakeProfit } from './fibonacci-calculator';

type AutoTradingRow = typeof autoTradingConfig.$inferSelect;

export interface ExecutionValidatorDeps extends FilterValidatorDeps {
  getCachedConfig: (walletId: string, userId?: string) => Promise<AutoTradingRow | null>;
}

export const resolveConfig = async (
  deps: ExecutionValidatorDeps,
  watcher: ActiveWatcher
): Promise<EffectiveAutoTradingConfig | null> => {
  let config: EffectiveAutoTradingConfig | null = await deps.getCachedConfig(watcher.walletId, watcher.userId);
  if (config && watcher.profileId) {
    const [profileRow] = await db.select().from(tradingProfiles)
      .where(eq(tradingProfiles.id, watcher.profileId)).limit(1);
    if (profileRow) config = applyProfileOverrides(config, profileRow);
  }
  return config;
};

interface TpConfig {
  tpCalculationMode: NonNullable<AutoTradingRow['tpCalculationMode']>;
  effectiveFibLevel: NonNullable<AutoTradingRow['fibonacciTargetLevelLong']>;
  fibonacciSwingRange: NonNullable<AutoTradingRow['fibonacciSwingRange']>;
  fibonacciTargetLevelLong: NonNullable<AutoTradingRow['fibonacciTargetLevelLong']>;
  fibonacciTargetLevelShort: NonNullable<AutoTradingRow['fibonacciTargetLevelShort']>;
}

export const resolveTpConfig = (
  config: AutoTradingRow | null,
  direction: PositionSide
): TpConfig => {
  const tpCalculationMode = config?.tpCalculationMode ?? 'default';
  const fibonacciTargetLevelLong = config?.fibonacciTargetLevelLong ?? config?.fibonacciTargetLevel ?? '2';
  const fibonacciTargetLevelShort = config?.fibonacciTargetLevelShort ?? config?.fibonacciTargetLevel ?? '1.272';
  const effectiveFibLevel = direction === 'LONG' ? fibonacciTargetLevelLong : fibonacciTargetLevelShort;
  const fibonacciSwingRange = config?.fibonacciSwingRange ?? 'nearest';

  return { tpCalculationMode, effectiveFibLevel, fibonacciSwingRange, fibonacciTargetLevelLong, fibonacciTargetLevelShort };
};

const DEFAULT_OBV_LOOKBACK = { LONG: 7, SHORT: 5 } as const;

export const buildFilterConfig = (config: AutoTradingRow): FilterValidatorConfig => ({
  ...buildFilterConfigFromDb(config),
  volumeFilterConfig: {
    longConfig: {
      useObvCheck: config.useObvCheckLong ?? false,
      obvLookback: config.volumeFilterObvLookbackLong ?? DEFAULT_OBV_LOOKBACK.LONG,
    },
    shortConfig: {
      useObvCheck: config.useObvCheckShort ?? true,
      obvLookback: config.volumeFilterObvLookbackShort ?? DEFAULT_OBV_LOOKBACK.SHORT,
    },
  },
} as FilterValidatorConfig);

export const validateRiskReward = (
  setup: TradingSetup,
  effectiveTakeProfit: number | undefined,
  tpCalculationMode: string,
  config: AutoTradingRow | null,
  logBuffer: WatcherLogBuffer
): { valid: boolean } => {
  if (setup.stopLoss && effectiveTakeProfit) {
    const { entryPrice, stopLoss } = setup;
    const takeProfit = effectiveTakeProfit;
    const minRequired = minRewardToRiskOf(config, setup.direction);
    const { rewardToRisk: riskRewardRatio, refusal } = checkEntryLevels({ side: setup.direction, entryPrice, stopLoss, takeProfit, minRewardToRisk: minRequired });

    if (riskRewardRatio === null) {
      logBuffer.addValidationCheck({
        name: 'Risk/Reward',
        passed: false,
        reason: 'Invalid stop loss - no risk',
      });
      logBuffer.addRejection({
        setupType: setup.type,
        direction: setup.direction,
        reason: 'Invalid stop loss - no risk',
        details: { entryPrice, stopLoss },
      });
      logBuffer.completeSetupValidation('blocked', 'Invalid stop loss');
      return { valid: false };
    }

    if (refusal) {
      const usingFibonacci = tpCalculationMode === 'fibonacci' && effectiveTakeProfit !== setup.takeProfit;
      const reason = usingFibonacci ? 'Insufficient R:R (Fibonacci TP)' : 'Insufficient R:R ratio';
      logBuffer.addValidationCheck({
        name: 'Risk/Reward',
        passed: false,
        value: riskRewardRatio.toFixed(2),
        expected: `>= ${minRequired}`,
        reason,
      });
      logBuffer.addRejection({
        setupType: setup.type,
        direction: setup.direction,
        reason,
        details: {
          riskReward: riskRewardRatio.toFixed(2),
          minRequired,
          tpMode: tpCalculationMode,
          takeProfit: takeProfit.toFixed(4),
          entryPrice: entryPrice.toFixed(4),
        },
      });
      logBuffer.completeSetupValidation('blocked', reason);
      return { valid: false };
    }

    logBuffer.addValidationCheck({
      name: 'Risk/Reward',
      passed: true,
      value: riskRewardRatio.toFixed(2),
      expected: `>= ${minRequired}`,
    });
    logBuffer.log('✓', 'Risk/Reward ratio validated', {
      riskRewardRatio: riskRewardRatio.toFixed(2),
      minRequired,
      direction: setup.direction,
    });
  } else if (!setup.stopLoss) {
    logBuffer.addRejection({
      setupType: setup.type,
      direction: setup.direction,
      reason: 'Missing stop loss',
    });
    logBuffer.warn('✗', 'Missing stop loss', { setup: setup.type, direction: setup.direction });
    return { valid: false };
  } else {
    logBuffer.log('·', 'Setup without take profit - skipping R:R validation');
  }

  return { valid: true };
};

interface TargetRequest {
  setup: TradingSetup;
  cycleKlines: Kline[];
  interval: string;
  tpConfig: TpConfig;
}

const readUsableTarget = async ({ setup, cycleKlines, interval, tpConfig }: TargetRequest): Promise<number | undefined | 'none'> => {
  if (tpConfig.tpCalculationMode !== 'fibonacci') return setup.takeProfit;
  const target = await calculateFibonacciTakeProfit({
    klines: cycleKlines,
    direction: setup.direction,
    fibonacciTargetLevel: tpConfig.effectiveFibLevel,
    interval,
    swingRange: tpConfig.fibonacciSwingRange,
  });
  return target !== null && isBeyondEntry(setup, target) ? target : 'none';
};

const listActivePositions = (walletId: string): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), inArray(tradeExecutions.status, ['open', 'pending'])));

const findOpposite = (positions: TradeExecution[], { symbol }: ActiveWatcher, direction: PositionSide): TradeExecution | undefined =>
  positions.find((pos) => pos.symbol === symbol && pos.side !== direction);

const findManual = (positions: TradeExecution[], { symbol }: ActiveWatcher): TradeExecution | undefined =>
  positions.find((pos) => pos.symbol === symbol && !pos.setupType);

interface SetupToFilter {
  deps: ExecutionValidatorDeps;
  filterValidator: FilterValidator;
  watcher: ActiveWatcher;
  setup: TradingSetup;
  cycleKlines: Kline[];
  logBuffer: WatcherLogBuffer;
}

export const validateSetupFilters = async ({ deps, filterValidator, watcher, setup, cycleKlines, logBuffer }: SetupToFilter): Promise<boolean> => {
  const config = await resolveConfig(deps, watcher);
  const tpConfig = resolveTpConfig(config, setup.direction);
  const takeProfit = await readUsableTarget({ setup, cycleKlines, interval: watcher.interval, tpConfig });
  if (takeProfit === 'none') return false;

  const rrValidation = validateRiskReward(setup, takeProfit, tpConfig.tpCalculationMode, config, logBuffer);
  if (!rrValidation.valid) return false;

  const cooldownCheck = await cooldownService.checkCooldown(
    { strategyId: setup.type, symbol: watcher.symbol, interval: watcher.interval, walletId: watcher.walletId }, config ?? {}
  );
  if (cooldownCheck.inCooldown) return false;

  if (!isDirectionAllowed(config?.directionMode ?? 'auto', setup.direction)) return false;
  if (!isSideAllowedOnMarket(watcher.marketType, setup.direction)) return false;

  if (!config) return false;

  const filterValidation = await filterValidator.validateFilters({
    watcher,
    setup,
    config: buildFilterConfig(config),
    cycleKlines,
    logBuffer,
  });
  if (!filterValidation.passed) return false;

  const activePositions = await listActivePositions(watcher.walletId);
  return !findManual(activePositions, watcher) && !findOpposite(activePositions, watcher, setup.direction);
};

export interface ExecutionChecksResult {
  passed: boolean;
  openPositions: TradeExecution[];
  sameDirectionPositions: TradeExecution[];
  dynamicSize: { quantity: number; sizePercent: number; reason?: string };
  reachedFiboLevels: FiboLevel[];
  activeWatchersForWallet: number;
  effectiveMaxPositionSize: number;
  release: () => void;
}

interface SetupRefusal {
  check: string;
  value?: string;
  reason: string;
  rejection: string;
  outcome: string;
  details?: Record<string, string | number | boolean | null>;
}

const refuseSetup = (setup: TradingSetup, logBuffer: WatcherLogBuffer, refusal: SetupRefusal): null => {
  const { check, value, reason, rejection, outcome, details } = refusal;
  logBuffer.addValidationCheck({ name: check, passed: false, ...(value === undefined ? {} : { value }), reason });
  logBuffer.addRejection({ setupType: setup.type, direction: setup.direction, reason: rejection, ...(details ? { details } : {}) });
  logBuffer.completeSetupValidation('blocked', outcome);
  return null;
};

const cooldownRefusal = ({ cooldownUntil, reason }: CooldownCheck): SetupRefusal => {
  const remainingMs = cooldownUntil ? cooldownUntil.getTime() - Date.now() : 0;
  const remainingMinutes = Math.ceil(remainingMs / TIME_MS.MINUTE);
  return {
    check: 'Cooldown',
    value: `${remainingMinutes}m remaining`,
    reason: reason ?? 'Active',
    rejection: 'Cooldown active',
    outcome: 'Cooldown active',
    details: { remainingMinutes, cooldownReason: reason ?? 'N/A' },
  };
};

const findPositionConflict = (openPositions: TradeExecution[], watcher: ActiveWatcher, { direction }: TradingSetup, logBuffer: WatcherLogBuffer): SetupRefusal | null => {
  const opposite = findOpposite(openPositions, watcher, direction);
  if (opposite) {
    const reason = 'Opposite position exists';
    return { check: 'Position Conflict', value: opposite.side, reason, rejection: reason, outcome: reason, details: { existingDirection: opposite.side } };
  }
  logBuffer.addValidationCheck({ name: 'Position Conflict', passed: true, reason: 'No conflict' });

  const manual = findManual(openPositions, watcher);
  if (manual) {
    const reason = 'Manual position exists on symbol';
    return { check: 'Manual Position Guard', value: manual.side, reason, rejection: reason, outcome: reason, details: { manualPositionSide: manual.side } };
  }
  logBuffer.addValidationCheck({ name: 'Manual Position Guard', passed: true, reason: 'No manual position' });
  return null;
};

interface PyramidRequest {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  config: EffectiveAutoTradingConfig;
  cycleKlines: Kline[];
  existingPositions: number;
  logBuffer: WatcherLogBuffer;
}

const checkPyramiding = async ({ watcher, setup, config, cycleKlines, existingPositions, logBuffer }: PyramidRequest): Promise<FiboLevel[] | null> => {
  if (existingPositions === 0) return [];
  if (!config.pyramidingEnabled) {
    const reason = 'Pyramiding disabled';
    return refuseSetup(setup, logBuffer, { check: 'Pyramiding', value: `${existingPositions} positions`, reason, rejection: reason, outcome: reason, details: { existingPositions } });
  }

  const evaluation = await pyramidingService.evaluatePyramidByMode({
    userId: watcher.userId, walletId: watcher.walletId, symbol: watcher.symbol, direction: setup.direction, config,
    currentPrice: setup.entryPrice, klines: cycleKlines, stopLoss: setup.stopLoss ?? null,
  });
  const { currentEntries, maxEntries, mode = 'static', reason, adxValue = null } = evaluation;
  const value = `${currentEntries}/${maxEntries}`;

  if (!evaluation.canPyramid) {
    return refuseSetup(setup, logBuffer, {
      check: 'Pyramiding', value, reason, rejection: reason, outcome: reason, details: { currentEntries, maxEntries, mode, adxValue },
    });
  }

  logBuffer.addValidationCheck({ name: 'Pyramiding', passed: true, value, reason: 'Allowed' });
  logBuffer.log('>', 'Pyramiding opportunity', {
    currentEntries,
    suggestedSize: evaluation.suggestedSize,
    mode,
    adxValue,
    adjustedScaleFactor: evaluation.adjustedScaleFactor ?? null,
    fiboLevel: evaluation.fiboTriggerLevel ?? null,
  });
  return evaluation.fiboReachedLevels ?? [];
};

interface RiskRequest {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  limits: EffectiveAutoTradingConfig;
  openPositions: TradeExecution[];
  addsToExecutionId: string | undefined;
  quantity: number;
}

const checkRiskBehindTheLock = async ({ watcher, setup, limits, openPositions, addsToExecutionId, quantity }: RiskRequest): Promise<{ isValid: boolean; reason?: string }> => {
  const heldNow = await db.select({ id: tradeExecutions.id }).from(tradeExecutions).where(and(
    eq(tradeExecutions.walletId, watcher.walletId), eq(tradeExecutions.symbol, watcher.symbol), eq(tradeExecutions.status, 'open')
  ));
  const heldWhenChecked = new Set(openPositions.filter(({ symbol }) => symbol === watcher.symbol).map(({ id }) => id));
  const anotherEntryWentFirst = heldNow.some(({ id }) => !heldWhenChecked.has(id));
  if (anotherEntryWentFirst) return { isValid: false, reason: 'Another entry on the symbol went first' };

  return riskManagerService.validateNewPosition({
    walletId: watcher.walletId,
    config: limits,
    entry: { side: setup.direction, entryPrice: setup.entryPrice, quantity, stopLoss: setup.stopLoss, addsToExecutionId },
  });
};

const findSideRefusal = (watcher: ActiveWatcher, setup: TradingSetup, { directionMode }: EffectiveAutoTradingConfig, logBuffer: WatcherLogBuffer): SetupRefusal | null => {
  if (!isDirectionAllowed(directionMode, setup.direction)) {
    const directionLabel = directionMode.replace('_', ' ');
    return {
      check: 'Direction Mode', value: setup.direction, reason: `${directionLabel} mode`,
      rejection: `Direction mode: ${directionMode}`, outcome: `Direction mode: ${directionLabel}`,
    };
  }
  logBuffer.addValidationCheck({ name: 'Direction Mode', passed: true, reason: directionMode });

  if (isSideAllowedOnMarket(watcher.marketType, setup.direction)) return null;
  return {
    check: 'Spot Side', value: setup.direction, reason: 'Spot cannot short',
    rejection: 'Spot wallets cannot open short positions', outcome: 'Spot cannot short',
  };
};

interface ExecutionToCheck {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  config: EffectiveAutoTradingConfig;
  cycleKlines: Kline[];
  filterValidator: FilterValidator;
  getWatcherStatus: (walletId: string) => { active: boolean; watchers: number };
  walletBalance: number;
  logBuffer: WatcherLogBuffer;
  limits?: EffectiveAutoTradingConfig;
}

export const validateExecutionChecks = async ({
  watcher,
  setup,
  config,
  cycleKlines,
  filterValidator,
  getWatcherStatus,
  walletBalance,
  logBuffer,
  limits = config,
}: ExecutionToCheck): Promise<ExecutionChecksResult | null> => {
  const refuse = (refusal: SetupRefusal): null => refuseSetup(setup, logBuffer, refusal);
  const pass = (name: string, reason: string): void => logBuffer.addValidationCheck({ name, passed: true, reason });

  const [activePositions, cooldownCheck] = await Promise.all([
    listActivePositions(watcher.walletId),
    cooldownService.checkCooldown(
      { strategyId: setup.type, symbol: watcher.symbol, interval: watcher.interval, walletId: watcher.walletId }, config
    ),
  ]);
  const openPositions = activePositions.filter(p => p.status === 'open');

  if (cooldownCheck.inCooldown) return refuse(cooldownRefusal(cooldownCheck));
  pass('Cooldown', 'OK');

  const sideRefusal = findSideRefusal(watcher, setup, config, logBuffer);
  if (sideRefusal) return refuse(sideRefusal);

  const { passed, rejectionReason, rejectionDetails } =
    await filterValidator.validateFilters({ watcher, setup, config: buildFilterConfig(config), cycleKlines, logBuffer });
  if (!passed) {
    return refuse({
      check: 'Filters',
      reason: rejectionReason ?? 'Failed',
      rejection: rejectionReason ?? 'Filter validation failed',
      outcome: rejectionReason ?? 'Filter failed',
      details: rejectionDetails as SetupRefusal['details'],
    });
  }
  pass('Filters', 'All passed');

  const conflict = findPositionConflict(openPositions, watcher, setup, logBuffer);
  if (conflict) return refuse(conflict);

  const sameDirectionPositions = openPositions.filter((pos) => pos.symbol === watcher.symbol && pos.side === setup.direction);
  const reachedFiboLevels = await checkPyramiding({ watcher, setup, config, cycleKlines, existingPositions: sameDirectionPositions.length, logBuffer });
  if (!reachedFiboLevels) return null;

  const activeWatchersForWallet = getWatcherStatus(watcher.walletId).watchers;
  const dynamicSize = await pyramidingService.calculateDynamicPositionSize({
    userId: watcher.userId, walletId: watcher.walletId, symbol: watcher.symbol, direction: setup.direction, config,
    walletBalance, entryPrice: setup.entryPrice, marketType: watcher.marketType,
    activeWatchersCount: activeWatchersForWallet > 0 ? activeWatchersForWallet : undefined,
  });
  if (dynamicSize.quantity <= 0) {
    return refuse({
      check: 'Position Sizing', reason: dynamicSize.reason, rejection: 'Zero quantity from sizing', outcome: 'Zero quantity', details: { reason: dynamicSize.reason },
    });
  }
  logBuffer.addValidationCheck({ name: 'Position Sizing', passed: true, value: dynamicSize.quantity.toFixed(4), reason: 'OK' });

  const release = await walletLockService.acquire(watcher.walletId);

  let riskValidation: { isValid: boolean; reason?: string };
  try {
    riskValidation = await checkRiskBehindTheLock({
      watcher, setup, limits, openPositions, addsToExecutionId: sameDirectionPositions[0]?.id, quantity: dynamicSize.quantity,
    });
  } catch (error) {
    release();
    throw error;
  }

  if (!riskValidation.isValid) {
    release();
    const { reason } = riskValidation;
    return refuse({
      check: 'Risk Management', reason: reason ?? 'Failed', rejection: 'Risk validation failed', outcome: reason ?? 'Risk validation failed',
      details: { reason: reason ?? 'Unknown' },
    });
  }
  pass('Risk Management', 'OK');

  return {
    passed: true,
    openPositions,
    sameDirectionPositions,
    dynamicSize,
    reachedFiboLevels,
    activeWatchersForWallet,
    effectiveMaxPositionSize: parseFloat(config.maxPositionSize),
    release,
  };
};
