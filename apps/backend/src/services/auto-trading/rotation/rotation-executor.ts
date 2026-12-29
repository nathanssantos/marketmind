import type { Interval, MarketType } from '@marketmind/types';
import { TRADING_DEFAULTS } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../../db';
import { activeWatchers as activeWatchersTable } from '../../../db/schema';
import { calculateRequiredKlines } from '../../../utils/kline-calculator';
import { parseDynamicSymbolExcluded } from '../../../utils/profile-transformers';
import { serializeError } from '../../../utils/errors';
import type { RotationConfig, RotationResult } from '../../dynamic-symbol-rotation';
import { getKlineMaintenance } from '../../kline-maintenance';
import { prefetchKlines } from '../../kline-prefetch';
import type { ActiveWatcher, RotationManagerDeps, RotationPendingWatcher } from '../types';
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

export const countDynamicWatchersForInterval = (
  watchers: Map<string, ActiveWatcher>,
  walletId: string,
  interval: string,
  marketType: MarketType
): number => {
  let count = 0;
  for (const watcher of watchers.values()) {
    if (watcher.walletId === walletId && !watcher.isManual && watcher.interval === interval && watcher.marketType === marketType) count++;
  }
  return count;
};

export const applyRotationWithQueue = async (
  deps: RotationManagerDeps,
  rotationPendingWatchers: Map<string, RotationPendingWatcher>,
  recentlyRotatedWatchers: Map<string, number>,
  walletId: string,
  userId: string,
  result: RotationResult,
  interval: string,
  profileId?: string,
  marketType: MarketType = 'FUTURES',
  targetCandleClose?: number
): Promise<string[]> => {
  const addedWatcherIds: string[] = [];

  for (const symbol of result.removed) {
    await deps.stopWatcher(walletId, symbol, interval, marketType);
  }

  const activeWatchers = deps.getActiveWatchers();
  const currentDynamicCount = countDynamicWatchersForInterval(activeWatchers, walletId, interval, marketType);
  const maxToAdd = Math.max(0, result.targetLimit - currentDynamicCount);

  const symbolsToAdd = result.added
    .filter(symbol => {
      const existingWatcher = activeWatchers.get(`${walletId}-${symbol}-${interval}-${marketType}`);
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
  const requiredKlinesForRotation = calculateRequiredKlines();
  const readySymbols = await withoutFailures(symbolsToAdd, async (symbol) => {
    log('> [DynamicRotation] Starting prefetch', { symbol, interval, marketType, targetCount: requiredKlinesForRotation });
    const prefetchResult = await prefetchKlines({
      symbol,
      interval,
      marketType,
      targetCount: requiredKlinesForRotation,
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
    await klineMaintenance.forceCheckSymbol(symbol, interval as Interval, marketType);
  });

  for (const symbol of readySymbols) {
    const watcherId = `${walletId}-${symbol}-${interval}-${marketType}`;
    const isStarted = await addsSymbol(symbol, () =>
      deps.startWatcher(walletId, userId, symbol, interval, profileId, false, marketType, false, false, true, targetCandleClose)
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

export const applyRotation = async (
  deps: RotationManagerDeps,
  walletId: string,
  userId: string,
  result: RotationResult,
  interval: string,
  profileId?: string,
  marketType: MarketType = 'FUTURES'
): Promise<string[]> => {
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
  const validations: Array<{ symbol: string; gapsFilled: number; corruptedFixed: number }> = [];

  const activeWatchers = deps.getActiveWatchers();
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

  const requiredKlinesForApply = calculateRequiredKlines();
  const readySymbols = await withoutFailures(symbolsToAdd, async (symbol) => {
    log('> [Rotation] Starting prefetch', { symbol, interval, marketType, targetCount: requiredKlinesForApply });
    const prefetchResult = await prefetchKlines({ symbol, interval, marketType, targetCount: requiredKlinesForApply, silent: false });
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
      interval as Interval,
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
      deps.startWatcher(walletId, userId, symbol, interval, profileId, false, marketType, false, false, true)
    );
    if (isStarted) addedWatcherIds.push(`${walletId}-${symbol}-${interval}-${marketType}`);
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
    capitalRequirement: config.walletBalance !== undefined ? {
      walletBalance: config.walletBalance,
      leverage: config.leverage ?? 1,
      targetWatchersCount: config.targetWatcherCount,
      positionSizePercent: TRADING_DEFAULTS.POSITION_SIZE_PERCENT,
    } : undefined,
    useBtcCorrelationFilter: config.useBtcCorrelationFilter,
    directionMode: config.directionMode,
  };
};

export const restoreRotationStates = async (
  startDynamicRotation: (walletId: string, userId: string, settings: RotationSettings) => Promise<void>,
  persistedWatchers: Array<{
    walletId: string;
    userId: string;
    interval: string;
    marketType: string | null;
    isManual: boolean;
    profileId: string | null;
  }>,
  _getDynamicWatcherCount: (walletId: string) => number
): Promise<void> => {
  const dynamicWatchersByWallet = new Map<string, {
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
        userId: pw.userId,
        interval: pw.interval,
        marketType: (pw.marketType as MarketType) ?? 'FUTURES',
        profileId: pw.profileId ?? undefined,
        count: 1,
      });
    }
  }

  if (dynamicWatchersByWallet.size === 0) {
    log('> [Startup] No dynamic watchers to restore rotation for');
    return;
  }

  for (const [key, watcherInfo] of dynamicWatchersByWallet.entries()) {
    const walletId = key.split(':')[0]!;
    const { userId, interval, marketType, profileId, count } = watcherInfo;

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
