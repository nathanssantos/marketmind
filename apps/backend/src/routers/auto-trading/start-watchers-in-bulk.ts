import { AUTO_TRADING_CONFIG, type ExchangeId } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DatabaseType } from '../../db/client';
import { activeWatchers, autoTradingConfig, type Wallet } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { getMinNotionalFilterService, type AffordableSymbols } from '../../services/auto-trading/min-notional-filter';
import { getOpportunityScoringService } from '../../services/auto-trading/opportunity-scoring';
import { applyProfileOverrides } from '../../services/auto-trading/profile-applicator';
import { loadRotationSettings } from '../../services/auto-trading/rotation/rotation-settings';
import { tradingProfileQueries } from '../../services/database/tradingProfileQueries';
import { assertWalletIsActive, walletQueries } from '../../services/database/walletQueries';
import { checkKlineAvailability } from '../../services/klines/kline-prefetch';
import { serializeError } from '../../utils/errors';
import { assertNotLiveSpot } from '../../utils/trading-validation';
import { badRequest } from '../../utils/trpc-errors';
import { log } from './log';
import { isConfigOf, orderBudgetOf, readConfig } from './own-config';

const WATCHERS_MAX = AUTO_TRADING_CONFIG.TARGET_COUNT.MAX;
const RANKED_SYMBOLS_PER_WATCHER = 4;

export const bulkWatchersInput = z.object({
  walletId: z.string(),
  symbols: z.array(z.string()).min(1).max(WATCHERS_MAX),
  interval: z.string(),
  profileId: z.string().optional(),
  marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
  targetCount: z.number().min(AUTO_TRADING_CONFIG.TARGET_COUNT.MIN).max(WATCHERS_MAX).optional(),
  isManual: z.boolean().optional(),
});

type BulkRequest = z.infer<typeof bulkWatchersInput>;

interface BulkStart {
  db: DatabaseType;
  userId: string;
  request: BulkRequest;
}

interface WatcherResult {
  symbol: string;
  success: boolean;
  error?: string;
  skippedReason?: 'insufficient_klines' | 'insufficient_capital';
  fromRanking: boolean;
}

interface BulkAnswer {
  results: WatcherResult[];
  successCount: number;
  failedCount: number;
  skippedKlinesCount: number;
  skippedCapitalCount: number;
  fromRankingCount: number;
  targetCount: number;
  effectiveTargetCount?: number;
  existingCount: number;
  maxWatcherLimit: number;
  targetMet: boolean;
  message?: string;
}

interface WatcherStarts {
  userId: string;
  request: BulkRequest;
  exchange: ExchangeId;
  useDynamicSelection: boolean;
  target: number;
  results: WatcherResult[];
  started: Set<string>;
  attempted: Set<string>;
}

export const exchangeOf = ({ exchange }: Wallet): ExchangeId => (exchange as ExchangeId | null) ?? 'BINANCE';

const readWatchedSymbols = async ({ db, request: { walletId, marketType } }: BulkStart): Promise<Set<string>> => {
  const watchers = await db
    .select({ symbol: activeWatchers.symbol })
    .from(activeWatchers)
    .where(and(eq(activeWatchers.walletId, walletId), eq(activeWatchers.marketType, marketType)));
  return new Set(watchers.map(({ symbol }) => symbol));
};

const readUseDynamicSelection = async (
  { userId, request: { profileId } }: BulkStart,
  walletConfig: Awaited<ReturnType<typeof readConfig>>,
): Promise<{ useDynamicSelection: boolean; config: Pick<NonNullable<typeof walletConfig>, 'positionSizePercent'> | undefined }> => {
  const profile = profileId ? await tradingProfileQueries.findByIdAndUser(profileId, userId) : null;
  const config = walletConfig ? applyProfileOverrides(walletConfig, profile) : undefined;
  return { config, useDynamicSelection: config?.useDynamicSymbolSelection ?? false };
};

const startWatcher = async (starts: WatcherStarts, symbol: string, fromRanking: boolean): Promise<void> => {
  const { userId, request, exchange, useDynamicSelection, results, started, attempted } = starts;
  const { walletId, interval, profileId, marketType } = request;
  if (attempted.has(symbol)) return;
  attempted.add(symbol);

  try {
    const { hasSufficient, totalAvailable, required } = await checkKlineAvailability(symbol, interval, marketType, true);
    if (!hasSufficient) {
      results.push({ symbol, success: false, error: `Insufficient klines: ${totalAvailable}/${required}`, skippedReason: 'insufficient_klines', fromRanking });
      return;
    }

    const isManualWatcher = request.isManual ?? !(useDynamicSelection || fromRanking);
    await autoTradingScheduler.startWatcher(
      walletId,
      userId,
      symbol,
      interval,
      profileId,
      false,
      marketType,
      isManualWatcher,
      false,
      false,
      undefined,
      exchange,
    );
    started.add(symbol);
    results.push({ symbol, success: true, fromRanking });
  } catch (error) {
    const reason = serializeError(error);
    results.push({ symbol, success: false, error: reason, fromRanking });
    log('✗ Failed to start watcher', { symbol, error: reason, fromRanking });
  }
};

const startUntilTheTarget = async (starts: WatcherStarts, symbols: string[], fromRanking: boolean): Promise<void> => {
  for (const symbol of symbols) {
    if (starts.started.size >= starts.target) return;
    await startWatcher(starts, symbol, fromRanking);
  }
};

const skipUnaffordable = ({ results }: WatcherStarts, symbols: string[], { orderValue, fromRanking }: { orderValue: number; fromRanking: boolean }): void => {
  for (const symbol of symbols) {
    results.push({
      symbol,
      success: false,
      error: `Order value ($${orderValue.toFixed(2)} USDT) below the minimum order`,
      skippedReason: 'insufficient_capital',
      fromRanking,
    });
  }
};

type FindAffordable = (symbols: string[]) => Promise<AffordableSymbols>;

const completeFromRanking = async (starts: WatcherStarts, orderValue: number, findAffordable: FindAffordable): Promise<void> => {
  const { request, started, attempted, target } = starts;
  log('> Fetching additional symbols from ranking', { current: started.size, target, needed: target - started.size });

  const scores = await getOpportunityScoringService().getSymbolScores(request.marketType, target * RANKED_SYMBOLS_PER_WATCHER);
  const { eligibleSymbols, excludedSymbols } = await findAffordable(scores.map(({ symbol }) => symbol).filter((symbol) => !attempted.has(symbol)));

  skipUnaffordable(starts, excludedSymbols, { orderValue, fromRanking: true });
  for (const symbol of excludedSymbols) attempted.add(symbol);
  await startUntilTheTarget(starts, eligibleSymbols, true);
};

const countResults = (results: WatcherResult[]): Pick<BulkAnswer, 'successCount' | 'failedCount' | 'skippedKlinesCount' | 'skippedCapitalCount' | 'fromRankingCount'> => {
  const successCount = results.filter(({ success }) => success).length;
  return {
    successCount,
    failedCount: results.length - successCount,
    skippedKlinesCount: results.filter(({ skippedReason }) => skippedReason === 'insufficient_klines').length,
    skippedCapitalCount: results.filter(({ skippedReason }) => skippedReason === 'insufficient_capital').length,
    fromRankingCount: results.filter(({ success, fromRanking }) => success && fromRanking).length,
  };
};

const readWalletOfTheRequest = async ({ userId, request: { walletId, marketType } }: BulkStart): Promise<Wallet> => {
  const wallet = await walletQueries.getByIdAndUser(walletId, userId);
  assertWalletIsActive(wallet);
  if (wallet.marketType && wallet.marketType !== marketType) {
    throw badRequest(`Cannot start ${marketType} watchers on ${wallet.marketType} wallet`);
  }
  assertNotLiveSpot(wallet, marketType);
  return wallet;
};

export const startWatchersInBulk = async (bulk: BulkStart): Promise<BulkAnswer> => {
  const { db, userId, request } = bulk;
  const { walletId, symbols, interval, profileId, marketType } = request;
  const targetCount = request.targetCount ?? symbols.length;
  log('> startWatchersBulk called', { walletId, symbols, interval, profileId, marketType, targetCount });

  const wallet = await readWalletOfTheRequest(bulk);
  const { config, useDynamicSelection } = await readUseDynamicSelection(bulk, await readConfig(db, { walletId, userId }));
  log('> Config loaded', { useDynamicSelection, maxWatcherLimit: WATCHERS_MAX, inputTargetCount: request.targetCount });

  const watchedSymbols = await readWatchedSymbols(bulk);
  const existingCount = watchedSymbols.size;
  const availableSlots = Math.max(0, WATCHERS_MAX - existingCount);
  const effectiveTargetCount = Math.min(targetCount, availableSlots);
  const limits = { targetCount, existingCount, maxWatcherLimit: WATCHERS_MAX };
  log('> Watcher limits', { existingCount, maxWatcherLimit: WATCHERS_MAX, availableSlots, requestedTarget: targetCount, effectiveTargetCount });

  if (availableSlots === 0) {
    log('! No available slots for new watchers', { existingCount, maxWatcherLimit: WATCHERS_MAX });
    return {
      results: [],
      ...countResults([]),
      ...limits,
      targetMet: false,
      message: `Limit reached: ${existingCount}/${WATCHERS_MAX} watchers already active`,
    };
  }

  const orderBudget = orderBudgetOf(wallet, config);
  const minNotionalFilter = getMinNotionalFilterService();
  const findAffordable: FindAffordable = (candidates) => minNotionalFilter.affordableSymbols({ symbols: candidates, ...orderBudget, marketType });
  const { orderValue, eligibleSymbols, excludedSymbols } = await findAffordable(symbols);
  if (excludedSymbols.length > 0) {
    log('> Capital filter applied to initial symbols', {
      skippedSymbols: excludedSymbols.length,
      orderValue: orderValue.toFixed(2),
      walletBalance: orderBudget.walletBalance,
      eligibleFromInput: eligibleSymbols.length,
      targetCount: effectiveTargetCount,
    });
  }

  await db
    .update(autoTradingConfig)
    .set({ isEnabled: true, useDynamicSymbolSelection: true, updatedAt: new Date() })
    .where(isConfigOf({ walletId, userId }));

  const starts: WatcherStarts = {
    userId,
    request,
    exchange: exchangeOf(wallet),
    useDynamicSelection,
    target: effectiveTargetCount,
    results: [],
    started: new Set(),
    attempted: watchedSymbols,
  };
  skipUnaffordable(starts, excludedSymbols, { orderValue, fromRanking: false });
  await startUntilTheTarget(starts, eligibleSymbols, false);
  if (starts.started.size < effectiveTargetCount) await completeFromRanking(starts, orderValue, findAffordable);

  const { results } = starts;
  const counts = countResults(results);
  const targetMet = counts.successCount >= effectiveTargetCount;
  log('✓ Bulk watcher creation complete', {
    total: results.length,
    success: counts.successCount,
    capitalLimitedTarget: effectiveTargetCount,
    maxAffordableWatchers: eligibleSymbols.length,
    existingCount,
    maxWatcherLimit: WATCHERS_MAX,
    targetMet,
    fromRanking: counts.fromRankingCount,
    skippedInsufficientKlines: counts.skippedKlinesCount,
    skippedInsufficientCapital: counts.skippedCapitalCount,
  });

  if (useDynamicSelection && counts.successCount > 0) {
    const settings = await loadRotationSettings({ walletId, interval, marketType, targetWatcherCount: effectiveTargetCount, profileId });
    await autoTradingScheduler.startDynamicRotation(walletId, userId, settings);
  }

  return { results, ...counts, ...limits, effectiveTargetCount, targetMet };
};
