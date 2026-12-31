import type { TimeInterval, MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../../db';
import { activeWatchers as activeWatchersTable } from '../../../db/schema';
import { parseDynamicSymbolExcluded } from '../../../utils/profile-transformers';
import { serializeError } from '../../../utils/errors';
import type { RotationConfig, RotationResult } from '../dynamic-symbol-rotation';
import { getKlineMaintenance } from '../../kline-maintenance';
import { prefetchKlines } from '../../klines/kline-prefetch';
import { LIVE_STRATEGY } from '../../live-strategy/constants';
import { type ActiveWatcher, createWatcherId, type RotationManagerDeps, type RotationPendingWatcher, type WatcherKey } from '../types';
import { log } from '../utils';
import { loadRotationSettings, type RotationSettings, type SymbolSelectionSettings } from './rotation-settings';

const addsSymbol = async (symbol: string, add: () => Promise<unknown>): Promise<boolean> => {
  try {
    await add();
    return true;
  } catch (error) {
    log('✗ [DynamicRotation] Coin left out of the rotation', { symbol, error: serializeError(error) });
    return false;
  }
};

const withoutFailures = async (symbols: string[], prepare: (symbol: string) => Promise<unknown>): Promise<string[]> => {
  const isReady = await Promise.all(symbols.map((symbol) => addsSymbol(symbol, () => prepare(symbol))));
  return symbols.filter((_symbol, index) => isReady[index]);
};

const dynamicWatchersOf = (watchers: Map<string, ActiveWatcher>, market: Omit<WatcherKey, 'symbol'>): ActiveWatcher[] =>
  [...watchers.values()].filter((watcher) =>
    !watcher.isManual && watcher.walletId === market.walletId && watcher.interval === market.interval && watcher.marketType === market.marketType);

const leaveOnlyExitsTo = (symbols: string[], watchers: ActiveWatcher[]): void => {
  for (const watcher of watchers) watcher.takesNoEntries = symbols.includes(watcher.symbol);
};

const countDynamicWatchersForInterval = (
  watchers: Map<string, ActiveWatcher>,
  walletId: string,
  interval: string,
  marketType: MarketType
): number => dynamicWatchersOf(watchers, { walletId, interval, marketType }).length;

interface QueuedRotation {
  deps: RotationManagerDeps;
  rotationPendingWatchers: Map<string, RotationPendingWatcher>;
  recentlyRotatedWatchers: Map<string, number>;
  walletId: string;
  userId: string;
  result: RotationResult;
  interval: string;
  profileId?: string;
  marketType?: MarketType;
  targetCandleClose?: number;
}

export const applyRotationWithQueue = async ({
  deps,
  rotationPendingWatchers,
  recentlyRotatedWatchers,
  walletId,
  userId,
  result,
  interval,
  profileId,
  marketType = 'FUTURES',
  targetCandleClose,
}: QueuedRotation): Promise<string[]> => {
  const addedWatcherIds: string[] = [];

  for (const symbol of result.removed) {
    await deps.stopWatcher(walletId, symbol, interval, marketType);
  }

  const activeWatchers = deps.getActiveWatchers();
  leaveOnlyExitsTo(result.keptForTheirTrade, dynamicWatchersOf(activeWatchers, { walletId, interval, marketType }));
  const currentDynamicCount = countDynamicWatchersForInterval(activeWatchers, walletId, interval, marketType);
  const maxToAdd = Math.max(0, result.targetLimit - currentDynamicCount);

  const symbolsToAdd = result.added
    .filter(symbol => {
      const existingWatcher = activeWatchers.get(createWatcherId({ walletId, symbol, interval, marketType }));
      return !existingWatcher;
    })
    .slice(0, maxToAdd);

  if (symbolsToAdd.length > 0) {
    log('> [DynamicRotation] Backfilling new symbols', {
      count: symbolsToAdd.length,
      symbols: symbolsToAdd.join(', '),
      targetCandleClose: targetCandleClose ? new Date(targetCandleClose).toISOString() : 'not set',
    });
  }

  const klineMaintenance = getKlineMaintenance();
  const readySymbols = await withoutFailures(symbolsToAdd, async (symbol) => {
    log('> [DynamicRotation] Starting prefetch', { symbol, interval, marketType, targetCount: LIVE_STRATEGY.SERIES_CANDLES });
    const prefetchResult = await prefetchKlines({
      symbol,
      interval,
      marketType,
      targetCount: LIVE_STRATEGY.SERIES_CANDLES,
      silent: false,
    });
    log('> [DynamicRotation] Prefetch result', {
      symbol,
      success: prefetchResult.success,
      downloaded: prefetchResult.downloaded,
      totalInDb: prefetchResult.totalInDb,
      gaps: prefetchResult.gaps,
      alreadyComplete: prefetchResult.alreadyComplete,
      error: prefetchResult.error,
    });
    await klineMaintenance.forceCheckSymbol(symbol, interval as TimeInterval, marketType);
  });

  for (const symbol of readySymbols) {
    const watcherId = createWatcherId({ walletId, symbol, interval, marketType });
    const isStarted = await addsSymbol(symbol, () =>
      deps.startWatcher({ walletId, userId, symbol, interval, profileId, marketType, isManual: false, silent: true, targetCandleClose })
    );
    if (!isStarted) continue;
    addedWatcherIds.push(watcherId);

    recentlyRotatedWatchers.set(watcherId, Date.now());

    if (targetCandleClose) {
      rotationPendingWatchers.set(watcherId, {
        addedAt: Date.now(),
        targetCandleClose,
      });
    }
  }

  deps.addToProcessingQueue(addedWatcherIds);

  return addedWatcherIds;
};

interface RotationToApply {
  deps: RotationManagerDeps;
  walletId: string;
  userId: string;
  result: RotationResult;
  interval: string;
  profileId?: string;
  marketType?: MarketType;
}

export const applyRotation = async ({ deps, walletId, userId, result, interval, profileId, marketType = 'FUTURES' }: RotationToApply): Promise<string[]> => {
  const addedWatcherIds: string[] = [];

  for (const symbol of result.removed) {
    const existingWatcher = await db
      .select()
      .from(activeWatchersTable)
      .where(
        and(
          eq(activeWatchersTable.walletId, walletId),
          eq(activeWatchersTable.symbol, symbol),
          eq(activeWatchersTable.isManual, false)
        )
      )
      .limit(1);

    if (existingWatcher.length > 0) {
      await deps.stopWatcher(walletId, symbol, interval, marketType);
    }
  }

  const klineMaintenance = getKlineMaintenance();
  const validations: { symbol: string; gapsFilled: number; corruptedFixed: number }[] = [];

  const activeWatchers = deps.getActiveWatchers();
  leaveOnlyExitsTo(result.keptForTheirTrade, dynamicWatchersOf(activeWatchers, { walletId, interval, marketType }));
  const currentDynamicCount = countDynamicWatchersForInterval(activeWatchers, walletId, interval, marketType);
  const maxToAdd = Math.max(0, result.targetLimit - currentDynamicCount);

  const symbolsToAdd: string[] = [];
  for (const symbol of result.added) {
    if (symbolsToAdd.length >= maxToAdd) break;

    const existingWatcher = await db
      .select()
      .from(activeWatchersTable)
      .where(
        and(
          eq(activeWatchersTable.walletId, walletId),
          eq(activeWatchersTable.symbol, symbol)
        )
      )
      .limit(1);

    if (existingWatcher.length === 0) {
      symbolsToAdd.push(symbol);
    }
  }

  if (symbolsToAdd.length > 0) {
    log('> [Rotation] Backfilling new symbols', {
      count: symbolsToAdd.length,
      symbols: symbolsToAdd.join(', '),
    });
  }

  const readySymbols = await withoutFailures(symbolsToAdd, async (symbol) => {
    log('> [Rotation] Starting prefetch', { symbol, interval, marketType, targetCount: LIVE_STRATEGY.SERIES_CANDLES });
    const prefetchResult = await prefetchKlines({ symbol, interval, marketType, targetCount: LIVE_STRATEGY.SERIES_CANDLES, silent: false });
    log('> [Rotation] Prefetch result', {
      symbol,
      success: prefetchResult.success,
      downloaded: prefetchResult.downloaded,
      totalInDb: prefetchResult.totalInDb,
      gaps: prefetchResult.gaps,
      alreadyComplete: prefetchResult.alreadyComplete,
      error: prefetchResult.error,
    });

    const validationResult = await klineMaintenance.forceCheckSymbol(
      symbol,
      interval as TimeInterval,
      marketType
    );

    if (validationResult.gapsFilled > 0 || validationResult.corruptedFixed > 0) {
      validations.push({
        symbol,
        gapsFilled: validationResult.gapsFilled,
        corruptedFixed: validationResult.corruptedFixed,
      });
    }
  });

  for (const symbol of readySymbols) {
    const isStarted = await addsSymbol(symbol, () =>
      deps.startWatcher({ walletId, userId, symbol, interval, profileId, marketType, isManual: false, silent: true })
    );
    if (isStarted) addedWatcherIds.push(createWatcherId({ walletId, symbol, interval, marketType }));
  }

  if (validations.length > 0) {
    log('# [Rotation] Kline validations completed', {
      symbols: validations.map(v => v.symbol).join(', '),
      totalGapsFilled: validations.reduce((sum, v) => sum + v.gapsFilled, 0),
      totalCorruptedFixed: validations.reduce((sum, v) => sum + v.corruptedFixed, 0),
      details: validations,
    });
  }

  return addedWatcherIds;
};

export const buildRotationConfig = (config: SymbolSelectionSettings): RotationConfig => {
  const excludedSymbols = parseDynamicSymbolExcluded(config.dynamicSymbolExcluded);

  return {
    enabled: true,
    limit: config.targetWatcherCount,
    interval: config.interval,
    excludedSymbols,
    marketType: config.marketType,
    orderBudget: config.orderBudget,
    useBtcCorrelationFilter: config.useBtcCorrelationFilter,
    directionMode: config.directionMode,
  };
};

export const restoreRotationStates = async (
  startDynamicRotation: (walletId: string, userId: string, settings: RotationSettings) => Promise<void>,
  persistedWatchers: {
    walletId: string;
    userId: string;
    interval: string;
    marketType: string | null;
    isManual: boolean;
    profileId: string | null;
  }[],
  _getDynamicWatcherCount: (walletId: string) => number
): Promise<void> => {
  const dynamicWatchersByWallet = new Map<string, {
    walletId: string;
    userId: string;
    interval: string;
    marketType: MarketType;
    profileId?: string;
    count: number;
  }>();

  for (const pw of persistedWatchers) {
    if (pw.isManual) continue;

    const key = `${pw.walletId}:${pw.interval}`;
    const existing = dynamicWatchersByWallet.get(key);
    if (existing) {
      existing.count++;
    } else {
      dynamicWatchersByWallet.set(key, {
        walletId: pw.walletId,
        userId: pw.userId,
        interval: pw.interval,
        marketType: (pw.marketType as MarketType | null) ?? 'FUTURES',
        profileId: pw.profileId ?? undefined,
        count: 1,
      });
    }
  }

  if (dynamicWatchersByWallet.size === 0) {
    log('> [Startup] No dynamic watchers to restore rotation for');
    return;
  }

  for (const { walletId, userId, interval, marketType, profileId, count } of dynamicWatchersByWallet.values()) {
    try {
      const settings = await loadRotationSettings({ walletId, interval, marketType, profileId, targetWatcherCount: count });
      await startDynamicRotation(walletId, userId, settings);
    } catch (error) {
      log('! [Startup] Failed to restore rotation', {
        walletId,
        interval,
        error: serializeError(error),
      });
    }
  }
};
