import { checkEntryLevels, hasReachedMaxPositions } from '@marketmind/risk';
import type { MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { TRADING_CONFIG } from '../../constants';
import type { DatabaseType } from '../../db/client';
import { setupDetections, tradeExecutions, type AutoTradingConfig, type SetupDetection, type Wallet } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { isPaperWallet } from '../../services/binance/binance-futures-client';
import { assertWalletIsActive, walletQueries } from '../../services/database/walletQueries';
import { riskManagerService } from '../../services/executions/risk-manager';
import { generateEntityId } from '../../utils/id';
import { parseEnabledSetupTypes } from '../../utils/profile-transformers';
import { assertNotLiveSpot, assertSideAllowedOnMarket, SETUP_EXECUTION_IS_PAPER_ONLY } from '../../utils/trading-validation';
import { badRequest, notFound } from '../../utils/trpc-errors';
import { log } from './log';
import { readConfig } from './own-config';

interface SetupExecution {
  db: DatabaseType;
  userId: string;
  walletId: string;
  setupId: string;
  marketType: MarketType;
}

const readSetup = async ({ db, userId, setupId }: SetupExecution): Promise<SetupDetection> => {
  const [setup] = await db
    .select()
    .from(setupDetections)
    .where(and(eq(setupDetections.id, setupId), eq(setupDetections.userId, userId)))
    .limit(1);
  if (!setup) {
    log('✗ Setup not found', { setupId });
    throw notFound('Setup');
  }

  const { setupType, symbol, direction, entryPrice, stopLoss, takeProfit, confidence } = setup;
  log('> Setup found', { setupType, symbol, direction, entryPrice, stopLoss, takeProfit, confidence });
  return setup;
};

const readConfigThatAllows = async ({ db, userId, walletId }: SetupExecution, { setupType }: SetupDetection): Promise<AutoTradingConfig> => {
  const config = await readConfig(db, { walletId, userId });
  if (!config) {
    log('✗ Auto-trading config not found', { walletId });
    throw notFound('Auto-trading config');
  }
  if (!config.isEnabled) {
    log('! Auto-trading is disabled', { walletId });
    throw badRequest('Auto-trading is not enabled for this wallet');
  }

  const enabledTypes = parseEnabledSetupTypes(config.enabledSetupTypes);
  if (!enabledTypes.includes(setupType)) {
    log('! Setup type not enabled', { setupType, enabledTypes });
    throw badRequest(`Setup type ${setupType} is not enabled`);
  }
  return config;
};

const refuseWhenPositionsAreFull = async ({ db, walletId }: SetupExecution, { maxConcurrentPositions }: AutoTradingConfig): Promise<{ watchers: number }> => {
  const openPositions = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open')));
  const { watchers } = autoTradingScheduler.getWatcherStatus(walletId);
  log('> Current open positions', { count: openPositions.length, max: maxConcurrentPositions, activeWatchers: watchers });

  if (hasReachedMaxPositions({ openPositions: openPositions.length, maxConcurrentPositions })) {
    log('! Max concurrent positions reached', { current: openPositions.length, max: maxConcurrentPositions });
    throw badRequest(`Maximum concurrent positions (${maxConcurrentPositions}) reached`);
  }
  return { watchers };
};

const positionValueOf = ({ currentBalance }: Wallet, config: AutoTradingConfig, watchers: number): number => {
  const walletBalance = parseFloat(currentBalance ?? '0');
  const maxPositionSizePercent = parseFloat(config.maxPositionSize);
  const perWatcherExposurePercent = watchers > 0 ? 100 / watchers : maxPositionSizePercent;
  const effectivePositionSizePercent = Math.min(perWatcherExposurePercent, maxPositionSizePercent);
  const positionValue = (walletBalance * effectivePositionSizePercent) / 100;

  log('> Position sizing', {
    walletBalance: walletBalance.toFixed(2),
    maxPositionSizePercent,
    activeWatchers: watchers,
    perWatcherExposurePercent: perWatcherExposurePercent.toFixed(1),
    effectivePositionSizePercent: effectivePositionSizePercent.toFixed(1),
    positionValue: positionValue.toFixed(2),
  });
  return positionValue;
};

const refuseWhenTheRiskIsTooHigh = async (walletId: string, setup: SetupDetection, { config, positionValue }: { config: AutoTradingConfig; positionValue: number }): Promise<void> => {
  const entryPrice = parseFloat(setup.entryPrice);
  const { isValid, reason } = await riskManagerService.validateNewPositionLocked({
    walletId,
    config,
    entry: {
      side: setup.direction,
      entryPrice,
      quantity: positionValue / entryPrice,
      stopLoss: setup.stopLoss ? parseFloat(setup.stopLoss) : undefined,
    },
  });
  if (!isValid) {
    log('! Risk validation failed', { reason });
    throw badRequest(`Risk validation failed: ${reason}`);
  }
  log('✓ Risk validation passed');
};

const refuseBadLevels = ({ setupType, direction, ...setup }: SetupDetection): void => {
  if (!setup.stopLoss) {
    log('✗ Missing stop loss', { setupType });
    throw badRequest('Stop loss is required for trade execution');
  }
  if (!setup.takeProfit) {
    log('· Setup without take profit - skipping R:R validation', { setupType });
    return;
  }

  const entryPrice = parseFloat(setup.entryPrice);
  const stopLoss = parseFloat(setup.stopLoss);
  const takeProfit = parseFloat(setup.takeProfit);
  const minRequired = TRADING_CONFIG.MIN_RISK_REWARD_RATIO;
  const { rewardToRisk, refusal } = checkEntryLevels({ side: direction, entryPrice, stopLoss, takeProfit, minRewardToRisk: minRequired });
  if (rewardToRisk === null) {
    log('✗ Invalid stop loss - no risk', { setupType, direction, entryPrice, stopLoss });
    throw badRequest('Invalid stop loss - stop loss must be below entry for LONG or above entry for SHORT');
  }

  const riskRewardRatio = rewardToRisk.toFixed(2);
  if (refusal) {
    log('✗ Setup rejected - insufficient risk/reward ratio', { setupType, direction, entryPrice, stopLoss, takeProfit, riskRewardRatio, minRequired });
    throw badRequest(`Risk/reward ratio (${riskRewardRatio}:1) is below minimum required (${minRequired}:1)`);
  }
  log('✓ Risk/Reward ratio validated', { setupType, riskRewardRatio });
};

export const executeSetup = async (execution: SetupExecution): Promise<{ executionId: string; message: string }> => {
  const { db, userId, walletId, setupId, marketType } = execution;
  log('> executeSetup called', { setupId, walletId });

  const walletOfSetup = await walletQueries.getByIdAndUser(walletId, userId);
  assertWalletIsActive(walletOfSetup);
  assertNotLiveSpot(walletOfSetup, marketType);
  if (!isPaperWallet(walletOfSetup)) throw badRequest(SETUP_EXECUTION_IS_PAPER_ONLY);

  const setup = await readSetup(execution);
  const config = await readConfigThatAllows(execution, setup);
  const { watchers } = await refuseWhenPositionsAreFull(execution, config);

  const wallet = await walletQueries.getByIdAndUser(walletId, userId);
  if (wallet.marketType && wallet.marketType !== marketType) {
    throw badRequest(`Cannot execute ${marketType} setup on ${wallet.marketType} wallet`);
  }
  assertSideAllowedOnMarket(marketType, setup.direction);

  await refuseWhenTheRiskIsTooHigh(walletId, setup, { config, positionValue: positionValueOf(wallet, config, watchers) });
  refuseBadLevels(setup);

  const executionId = generateEntityId();
  const { setupType, symbol, direction, entryPrice, stopLoss, takeProfit } = setup;
  await db.insert(tradeExecutions).values({
    id: executionId,
    userId,
    walletId,
    setupId,
    setupType,
    symbol,
    side: direction,
    entryPrice,
    quantity: '0',
    stopLoss,
    takeProfit,
    openedAt: new Date(),
    status: 'open',
    marketType,
    entryInterval: setup.interval,
    originalStopLoss: stopLoss,
    highestPriceSinceEntry: entryPrice,
    lowestPriceSinceEntry: entryPrice,
    triggerKlineOpenTime: setup.detectedAt.getTime(),
  });
  log('✓ Trade execution created', { executionId, setupType, symbol, direction, entryPrice, stopLoss, takeProfit });

  return { executionId, message: 'Setup execution created successfully' };
};
