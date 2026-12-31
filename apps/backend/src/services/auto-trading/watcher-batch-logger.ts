import {
    colorize,
    MaintenanceLogBuffer,
    RotationLogBuffer,
    StartupLogBuffer,
    stripAnsi,
    WatcherLogBuffer,
    type BatchResult,
    type CorruptionFixEntry,
    type MaintenanceResult,
    type RestoredWatcherInfo,
    type RotationResult,
    type SetupLogEntry,
    type WatcherResult,
} from '@marketmind/logger';
import type { PendingOrdersCheckResult, PositionSyncResult, ReconnectionValidationResult } from '@marketmind/logger';
import { logger, serializeError } from '../../logging/logger';
import { appendToTradingEngineLog } from '../../logging/trading-engine-log';
import { priceCache } from '../market-data/price-cache';
import {
    formatBatchResults,
    formatDetailedLogs,
    formatMaintenanceResults,
    formatRotationNoChanges,
    formatRotationResults,
} from './watcher-batch-formatters';
import { header, ICONS, joinParts, section, whenAny } from './watcher-log-pieces';
import { formatPendingOrdersCheckResults, formatPositionSyncResults, formatReconnectionValidationResults } from './sync-result-formatters';

export {
  MaintenanceLogBuffer,
  RotationLogBuffer,
  StartupLogBuffer,
  WatcherLogBuffer,
  type BatchResult,
  type CorruptionFixEntry,
  type MaintenanceResult,
  type RestoredWatcherInfo,
  type RotationResult,
  type SetupLogEntry,
  type WatcherResult,
};

export {
  formatBatchResults,
  formatDetailedLogs,
  formatMaintenanceResults,
  formatRotationNoChanges,
  formatRotationResults,
} from './watcher-batch-formatters';

const STATUS = {
  SUCCESS: 'success',
  ERROR: 'error',
  PENDING: 'pending',
  SKIPPED: 'skipped',
  FAILED: 'failed',
} as const;

const writeToFile = (content: string): void => {
  try {
    appendToTradingEngineLog(stripAnsi(content));
  } catch (error) {
    logger.warn({ error: serializeError(error) }, 'Could not write to the trading engine log');
  }
};

export interface ConfigCacheStats {
  size: number;
  hits: number;
  misses: number;
  preloads: number;
  hitRate: number;
}

const formatPriceCacheStats = (): string => {
  const { size, metrics: { hits, misses, hitRate, apiFetches, websocketUpdates } } = priceCache.getStats();
  if (hits + misses <= 0) return '';
  return `  # price-cache: ${size} entries · ${(hitRate * 100).toFixed(1)}% hit · ${apiFetches} API · ${websocketUpdates} WS`;
};

const formatConfigCacheStats = (stats: ConfigCacheStats | undefined): string => {
  if (!stats || stats.hits + stats.misses <= 0) return '';
  return `  # config-cache: ${stats.size} entries · ${(stats.hitRate * 100).toFixed(1)}% hit · ${stats.preloads} preloaded`;
};

export const outputBatchResults = (batch: BatchResult, verbose = false, configCacheStats?: ConfigCacheStats): void => {
  const summary = formatBatchResults(batch);
  const hasSomethingToShow = batch.totalSetupsDetected > 0 || batch.totalTradesExecuted > 0 || batch.errorCount > 0;
  if (hasSomethingToShow) console.log(summary);
  writeToFile(`${summary}\n`);

  const cacheLines = [formatPriceCacheStats(), formatConfigCacheStats(configCacheStats)].filter(Boolean);
  if (cacheLines.length > 0) writeToFile(`${cacheLines.join('\n')}\n`);

  if (verbose) {
    const detailed = formatDetailedLogs(batch.watcherResults);
    if (detailed) {
      console.log(detailed);
      writeToFile(`${detailed}\n`);
    }
  }
};

export const createBatchResult = (
  batchId: number,
  startTime: Date,
  results: WatcherResult[]
): BatchResult => {
  const endTime = new Date();
  const filterBlocks = results.reduce((sum, r) => sum + r.filterChecks.filter(f => !f.passed).length, 0);
  return {
    batchId,
    startTime,
    endTime,
    totalWatchers: results.length,
    successCount: results.filter(r => r.status === STATUS.SUCCESS).length,
    skippedCount: results.filter(r => r.status === STATUS.SKIPPED).length,
    pendingCount: results.filter(r => r.status === STATUS.PENDING).length,
    errorCount: results.filter(r => r.status === STATUS.ERROR).length,
    totalSetupsDetected: results.reduce((sum, r) => sum + r.setupsDetected.length, 0),
    totalRejections: results.reduce((sum, r) => sum + r.rejections.length, 0),
    totalFilterBlocks: filterBlocks,
    totalTradesExecuted: results.reduce((sum, r) => sum + r.tradesExecuted, 0),
    watcherResults: results,
  };
};

const CLOCK_TIME = { hour: '2-digit', minute: '2-digit' } as const;

const formatRestoredWatcher = (w: RestoredWatcherInfo): string => {
  const type = w.isManual ? colorize('manual', 'cyan') : colorize('dynamic', 'magenta');
  const icon = w.status === STATUS.SUCCESS ? colorize(ICONS.SUCCESS, 'green') : colorize(ICONS.ERROR, 'red');
  const klines = w.totalKlinesInDb ? `${(w.totalKlinesInDb / 1000).toFixed(1)}k klines` : '';
  const nextCandle = w.nextCandleClose ? `next ${w.nextCandleClose.toLocaleTimeString([], CLOCK_TIME)}` : '';
  return `  ${colorize(ICONS.ACTION, 'dim')} ${colorize(w.symbol, 'bright')}/${w.interval} ${w.marketType} ${type} ` +
    `${icon} ${joinParts([klines, nextCandle])}`;
};

const formatFailedWatcher = ({ symbol, interval, marketType, error }: RestoredWatcherInfo): string =>
  `    ${colorize(ICONS.ERROR, 'red')} ${symbol}/${interval} ${marketType} ${colorize(error ?? 'Unknown error', 'red')}`;

export const formatStartupResults = (
  watchers: RestoredWatcherInfo[],
  persistedCount: number,
  durationMs: number,
  preloadedConfigs = 0,
  walletCount = 0
): string => {
  const successCount = watchers.filter(w => w.status === STATUS.SUCCESS).length;
  const failedWatchers = watchers.filter(w => w.status === STATUS.FAILED);
  const manualCount = watchers.filter(w => w.isManual).length;

  const outcome = joinParts([
    `${persistedCount} persisted`,
    colorize(`${ICONS.SUCCESS} ${successCount} restored`, 'green'),
    whenAny(failedWatchers.length, `${ICONS.ERROR} ${failedWatchers.length} failed`, 'red') || colorize(`${ICONS.SUCCESS} 0 failed`, 'dim'),
  ]);
  const origin = joinParts([
    colorize(`${manualCount} manual`, 'cyan'),
    colorize(`${watchers.length - manualCount} dynamic`, 'magenta'),
    whenAny(preloadedConfigs, `${preloadedConfigs} configs`, 'dim'),
    whenAny(walletCount, `${walletCount} wallets`, 'dim'),
  ]);

  return [
    '',
    header('auto-trading startup', new Date(), durationMs),
    `  ${outcome}`,
    `  ${origin}`,
    ...(watchers.length > 0 ? ['', ...watchers.map(formatRestoredWatcher)] : []),
    ...section(`  ${ICONS.ERROR} failed restorations`, 'red', failedWatchers.map(formatFailedWatcher)),
    '',
  ].join('\n');
};

export const outputStartupResults = (
  watchers: RestoredWatcherInfo[],
  persistedCount: number,
  durationMs: number,
  preloadedConfigs = 0,
  walletCount = 0
): void => {
  const summary = formatStartupResults(watchers, persistedCount, durationMs, preloadedConfigs, walletCount);
  console.log(summary);
  writeToFile(`${summary}\n`);
};

export const outputMaintenanceResults = (result: MaintenanceResult): void => {
  if (result.totalGapsFound === 0 && result.totalCorruptedFixed === 0 && result.type === 'periodic') return;

  const summary = formatMaintenanceResults(result);
  console.log(summary);
  writeToFile(`${summary}\n`);
};

export const outputRotationResults = (result: RotationResult): void => {
  if (!result.hasChanges) {
    const summary = formatRotationNoChanges(result);
    writeToFile(`${summary}\n`);
    return;
  }

  const summary = formatRotationResults(result);
  console.log(summary);
  writeToFile(`${summary}\n`);
};

export const outputReconnectionValidationResults = (result: ReconnectionValidationResult): void => {
  if (result.totalMismatches === 0) return;

  const summary = formatReconnectionValidationResults(result);
  console.log(summary);
  writeToFile(`${summary}\n`);
};

export const outputPositionSyncResults = (result: PositionSyncResult): void => {
  const hasIssues = result.totalOrphaned > 0 || result.totalUnknown > 0 || result.totalUpdated > 0;
  if (!hasIssues) return;

  const summary = formatPositionSyncResults(result);
  console.log(summary);
  writeToFile(`${summary}\n`);
};

export const outputPendingOrdersCheckResults = (result: PendingOrdersCheckResult): void => {
  const hasActivity = result.expiredCount > 0 || result.invalidCount > 0 || result.filledCount > 0 || result.errorCount > 0;
  if (!hasActivity) return;

  const summary = formatPendingOrdersCheckResults(result);
  console.log(summary);
  writeToFile(`${summary}\n`);
};
