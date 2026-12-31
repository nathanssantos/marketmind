import type { Kline, PositionSide, TimeInterval, TradingSetup } from '@marketmind/types';
import { alignToIntervalStart } from '@marketmind/types';
import { db } from '../../../db';
import { signalSuggestions } from '../../../db/schema';
import type { WatcherLogBuffer, WatcherResult } from '../watcher-batch-logger';
import { autoTradingLogBuffer } from '../auto-trading-log-buffer';
import { getWebSocketService } from '../../websocket';
import { generateEntityId } from '../../../utils/id';
import { getIntervalMs } from '../../../utils/interval-ms';
import { toStoredPrice } from '../../../utils/stored-decimals';
import type { AutoTradingConfig } from '../../../db/schema';
import type { ActiveWatcher, SignalProcessorDeps } from '../types';
import { minRewardToRiskOf } from '../validation/entry-levels';
import type { PineStrategy } from '../../pine/types';
import type { StrategyPlots } from '../../pine/strategy-plots';
import { detectSetups } from '../../indicator-engine';
import { fetchKlinesFromDbWithBackfill } from '../../backtesting/kline-fetcher';
import { BACKTEST_ENGINE } from '../../../constants';

interface HtfCacheEntry {
  klines: Kline[];
  fetchedAt: number;
  htfIntervalMs: number;
}
const htfCache = new Map<string, HtfCacheEntry>();

const cacheTfKey = (symbol: string, tf: string): string => `${symbol}_${tf}`;

const requiredTimeframesOf = ({ requiresTimeframes }: Partial<PineStrategy['metadata']>): string[] => requiresTimeframes ?? [];

const fetchSecondaryKlinesForStrategies = async (
  symbol: string,
  marketType: 'SPOT' | 'FUTURES',
  strategies: PineStrategy[],
): Promise<Record<string, Kline[]>> => {
  const requiredTfs = new Set<string>();
  for (const s of strategies) {
    for (const tf of requiredTimeframesOf(s.metadata)) requiredTfs.add(tf);
  }
  if (requiredTfs.size === 0) return {};

  const out: Record<string, Kline[]> = {};
  const now = Date.now();

  for (const tf of requiredTfs) {
    const cacheKey = cacheTfKey(symbol, tf);
    const htfIntervalMs = getIntervalMs(tf);
    const cached = htfCache.get(cacheKey);

    if (cached && now < alignToIntervalStart(cached.fetchedAt, tf as TimeInterval) + htfIntervalMs) {
      out[tf] = cached.klines;
      continue;
    }

    const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * htfIntervalMs;
    const startTime = new Date(now - warmupMs);
    const endTime = new Date(now);

    const klines = await fetchKlinesFromDbWithBackfill(
      symbol,
      tf as TimeInterval,
      marketType,
      startTime,
      endTime,
    );
    htfCache.set(cacheKey, { klines, fetchedAt: now, htfIntervalMs });
    out[tf] = klines;
  }

  return out;
};

export const __resetHtfCacheForTests = (): void => {
  htfCache.clear();
};

const MIN_CONFIDENCE = 50;
const DETAILS_SHOWN_APART: ReadonlySet<string> = new Set(['direction', 'entryPrice']);

type DetectionResult = Awaited<ReturnType<typeof detectSetups>>[number];

interface DetectionRejection {
  strategyName: string;
  confidence: number;
  rejection: NonNullable<DetectionResult['rejection']>;
  lastKline: Kline | undefined;
  logBuffer: WatcherLogBuffer;
}

const logDetectionRejection = ({ strategyName, confidence, rejection: { reason, details }, lastKline, logBuffer }: DetectionRejection): void => {
  const direction = details?.['direction'] as string | undefined;
  const entryPrice = details?.['entryPrice'] as number | undefined;

  if (direction && direction !== '-') {
    logBuffer.startSetupValidation({
      type: strategyName,
      direction: direction as PositionSide,
      entryPrice: entryPrice ?? (lastKline ? parseFloat(lastKline.close) : 0),
      confidence,
    });

    const detailValues = Object.entries(details ?? {})
      .filter(([name]) => !DETAILS_SHOWN_APART.has(name))
      .map(([name, value]) => `${name}=${value}`)
      .join(', ');

    logBuffer.addValidationCheck({
      name: reason.split(':')[0]?.trim() ?? reason,
      passed: false,
      reason: detailValues || reason,
    });

    logBuffer.completeSetupValidation('blocked', reason);
  }

  logBuffer.addRejection({ setupType: strategyName, direction: direction ?? '-', reason, details });
};

const logDetectedSetup = (setup: TradingSetup, confidence: number, logBuffer: WatcherLogBuffer): void => {
  const { type, direction, entryPrice, stopLoss, takeProfit, riskRewardRatio } = setup;
  logBuffer.addSetup({
    type,
    direction,
    confidence,
    entryPrice: toStoredPrice(entryPrice),
    stopLoss: stopLoss === undefined ? '-' : toStoredPrice(stopLoss),
    takeProfit: takeProfit === undefined ? '-' : toStoredPrice(takeProfit),
    riskReward: riskRewardRatio.toFixed(2),
  });
  logBuffer.log('>', 'Setup detected', { type, direction, confidence });
};

interface SetupDetectionRun {
  closedKlines: Kline[];
  filteredStrategies: PineStrategy[];
  effectiveConfig: AutoTradingConfig | null;
  directionMode: string;
  watcher: ActiveWatcher;
  logBuffer: WatcherLogBuffer;
  evaluateLastCandle?: (strategy: PineStrategy) => Promise<StrategyPlots>;
}

export const runSetupDetection = async ({
  closedKlines,
  filteredStrategies,
  effectiveConfig,
  directionMode,
  watcher,
  logBuffer,
  evaluateLastCandle,
}: SetupDetectionRun): Promise<TradingSetup[]> => {
  const currentIndex = closedKlines.length - 1;

  const secondaryKlines = await fetchSecondaryKlinesForStrategies(
    watcher.symbol,
    watcher.marketType,
    filteredStrategies,
  );

  const detectionResults = await detectSetups({
    klines: closedKlines,
    strategies: filteredStrategies,
    currentIndex,
    config: {
      minConfidence: MIN_CONFIDENCE,
      minRiskReward: Math.min(minRewardToRiskOf(effectiveConfig, 'LONG'), minRewardToRiskOf(effectiveConfig, 'SHORT')),
      silent: true,
      interval: watcher.interval as TimeInterval,
      directionMode: directionMode !== 'auto' ? directionMode as 'long_only' | 'short_only' : undefined,
      maxFibonacciEntryProgressPercentLong: effectiveConfig?.maxFibonacciEntryProgressPercentLong ? parseFloat(effectiveConfig.maxFibonacciEntryProgressPercentLong) : undefined,
      maxFibonacciEntryProgressPercentShort: effectiveConfig?.maxFibonacciEntryProgressPercentShort ? parseFloat(effectiveConfig.maxFibonacciEntryProgressPercentShort) : undefined,
      fibonacciSwingRange: effectiveConfig?.fibonacciSwingRange,
    },
    ...(Object.keys(secondaryKlines).length > 0 ? { secondaryKlines } : {}),
    ...(evaluateLastCandle ? { evaluateLastCandle } : {}),
  });

  const detectedSetups: TradingSetup[] = [];

  for (const result of detectionResults) {
    const strategyName = filteredStrategies.find((s) => s.metadata.id === result.strategyId)?.metadata.name ?? result.strategyId;
    if (result.rejection) logDetectionRejection({ strategyName, confidence: result.confidence, rejection: result.rejection, lastKline: closedKlines.at(-1), logBuffer });

    if (result.setup && result.confidence >= MIN_CONFIDENCE) {
      detectedSetups.push({ ...result.setup, triggerKlineIndex: result.triggerKlineIndex });
      logDetectedSetup(result.setup, result.confidence, logBuffer);
    }
  }

  return detectedSetups;
};

const textOrNull = (value: number | null | undefined): string | null => (value == null ? null : String(value));

interface SetupsToSuggest {
  detectedSetups: TradingSetup[];
  watcher: ActiveWatcher;
  watcherId: string;
  effectiveConfig: AutoTradingConfig | null;
  closedKlines: Kline[];
  lastCandle: Kline;
  deps: SignalProcessorDeps;
  logBuffer: WatcherLogBuffer;
}

export const handleSemiAssistedSetups = async ({
  detectedSetups,
  watcher,
  watcherId,
  effectiveConfig,
  closedKlines,
  lastCandle,
  deps,
  logBuffer,
}: SetupsToSuggest): Promise<void> => {
  const wsService = getWebSocketService();
  const userId = effectiveConfig?.userId ?? watcher.userId;
  const defaultPositionSizePercent = effectiveConfig?.positionSizePercent ?? '10';
  const intervalMs = getIntervalMs(watcher.interval);
  const expiresAt = new Date(Date.now() + intervalMs * 3);

  for (const setup of detectedSetups) {
    const passesFilters = await deps.validateSetupFilters({ watcher, setup, cycleKlines: closedKlines, logBuffer });
    if (!passesFilters) {
      logBuffer.log('~', 'Setup filtered out (semi-assisted)', {
        type: setup.type,
        direction: setup.direction,
      });
      continue;
    }

    const suggestion = {
      id: generateEntityId(),
      walletId: watcher.walletId,
      symbol: watcher.symbol,
      interval: watcher.interval,
      side: setup.direction,
      setupType: setup.type,
      entryPrice: textOrNull(setup.entryPrice) ?? '0',
      stopLoss: textOrNull(setup.stopLoss),
      takeProfit: textOrNull(setup.takeProfit),
      riskRewardRatio: textOrNull(setup.riskRewardRatio),
      confidence: setup.confidence,
    };

    await db.insert(signalSuggestions).values({
      ...suggestion,
      userId,
      watcherId,
      strategyId: setup.type,
      fibonacciProjection: setup.fibonacciProjection ? JSON.stringify(setup.fibonacciProjection) : null,
      triggerKlineOpenTime: lastCandle.openTime,
      status: 'pending',
      positionSizePercent: defaultPositionSizePercent,
      expiresAt,
    });

    logBuffer.log('>', 'Signal suggestion created (semi-assisted)', {
      type: setup.type,
      direction: setup.direction,
      entryPrice: setup.entryPrice,
    });

    wsService?.emitSignalSuggestion(userId, { ...suggestion, expiresAt: expiresAt.toISOString() });
  }
};

export const emitLogsToWebSocket = (
  watcherResults: WatcherResult[],
  activeWatchers: Map<string, ActiveWatcher>
): void => {
  const wsService = getWebSocketService();
  if (!wsService) return;

  for (const result of watcherResults) {
    const watcher = activeWatchers.get(result.watcherId);
    if (!watcher) continue;

    for (const logEntry of result.logs) {
      const entry = autoTradingLogBuffer.addLog(watcher.walletId, {
        timestamp: logEntry.timestamp.getTime(),
        level: logEntry.level,
        emoji: logEntry.emoji,
        message: logEntry.message,
        symbol: result.symbol,
        interval: result.interval,
      });
      wsService.emitAutoTradingLog(watcher.walletId, entry);
    }
  }
};
