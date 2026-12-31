import { and, desc, eq, lt } from 'drizzle-orm';
import type { BacktestResult, MultiWatcherBacktestResult } from '@marketmind/types';
import { TIME_MS } from '../../constants';
import { db } from '../../db/client';
import { backtestRuns, type BacktestRunRow } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';

export type CachedBacktestResult = Partial<BacktestResult> & { id: string; status: BacktestResult['status'] };
export type CachedMultiWatcherResult = Partial<MultiWatcherBacktestResult> & { id: string; status: BacktestResult['status'] };

const MAX_CACHE_SIZE = 100;
const HISTORY_RETENTION_DAYS = 90;
const HISTORY_RETENTION_MS = HISTORY_RETENTION_DAYS * TIME_MS.DAY;

export const backtestResults = new Map<string, { createdAt: number; data: CachedBacktestResult }>();
export const multiWatcherResults = new Map<string, { createdAt: number; data: CachedMultiWatcherResult }>();

export const inFlightRuns = new Map<string, Promise<void>>();

const evictOldestIfNeeded = (): void => {
  if (backtestResults.size < MAX_CACHE_SIZE) return;
  const [oldest] = [...backtestResults].sort(([, a], [, b]) => a.createdAt - b.createdAt);
  if (oldest) backtestResults.delete(oldest[0]);
};

export const setCacheEntry = (id: string, data: CachedBacktestResult): void => {
  evictOldestIfNeeded();
  backtestResults.set(id, { createdAt: Date.now(), data });
};

const safeStringify = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  try {
    return JSON.stringify(value);
  } catch (err) {
    logger.warn({ err: String(err) }, 'Failed to stringify backtest payload for persistence');
    return null;
  }
};

const safeParse = (value: string | null): unknown => {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch (err) {
    logger.warn({ err: String(err) }, 'Failed to parse backtest payload from DB');
    return undefined;
  }
};

const rowToCached = (row: BacktestRunRow): CachedBacktestResult => ({
  id: row.id,
  status: row.status as CachedBacktestResult['status'],
  config: safeParse(row.config) as CachedBacktestResult['config'],
  metrics: safeParse(row.metrics) as CachedBacktestResult['metrics'],
  equityCurve: safeParse(row.equityCurve) as CachedBacktestResult['equityCurve'],
  trades: safeParse(row.tradesJson) as CachedBacktestResult['trades'],
  startTime: row.startTime.toISOString(),
  endTime: row.endTime.toISOString(),
  duration: row.durationMs,
  ...(row.error ? { error: row.error } : {}),
});

export const summarizeRun = (
  { trades, metrics }: Pick<BacktestResult, 'trades' | 'metrics'>,
  initialCapital: number,
): Record<string, number> => ({
  trades: trades.length,
  winRate: metrics.winRate,
  totalPnl: metrics.totalPnl,
  totalPnlPercent: metrics.totalPnlPercent,
  finalEquity: initialCapital + metrics.totalPnl,
  maxDrawdown: metrics.maxDrawdown,
  maxDrawdownPercent: metrics.maxDrawdownPercent,
  profitFactor: metrics.profitFactor,
});

export const describeFailure = (error: unknown): { error: string; stack: string | undefined } => ({
  error: serializeError(error),
  stack: error instanceof Error ? error.stack : undefined,
});

export const persistTerminalRun = async (
  userId: string,
  data: CachedBacktestResult,
): Promise<void> => {
  if (data.status !== 'COMPLETED' && data.status !== 'FAILED') return;
  if (!data.startTime || !data.endTime || data.duration === undefined) return;

  try {
    await db.insert(backtestRuns).values({
      id: data.id,
      userId,
      status: data.status,
      config: safeStringify(data.config) ?? '{}',
      metrics: safeStringify(data.metrics),
      equityCurve: safeStringify(data.equityCurve),
      tradesJson: safeStringify(data.trades),
      error: data.error ?? null,
      startTime: new Date(data.startTime),
      endTime: new Date(data.endTime),
      durationMs: data.duration,
    });

    const cutoff = new Date(Date.now() - HISTORY_RETENTION_MS);
    await db
      .delete(backtestRuns)
      .where(and(eq(backtestRuns.userId, userId), lt(backtestRuns.createdAt, cutoff)));
  } catch (err) {
    logger.warn({ err: String(err), backtestId: data.id }, 'Failed to persist backtest run');
  }
};

export const findRunForUser = async (
  id: string,
  userId: string,
): Promise<CachedBacktestResult | undefined> => {
  const cached = backtestResults.get(id)?.data;
  if (cached) return cached;

  const row = await db.query.backtestRuns.findFirst({
    where: and(eq(backtestRuns.id, id), eq(backtestRuns.userId, userId)),
  });
  return row ? rowToCached(row) : undefined;
};

export const listRunsForUser = async (userId: string): Promise<CachedBacktestResult[]> => {
  const dbRows = await db
    .select()
    .from(backtestRuns)
    .where(eq(backtestRuns.userId, userId))
    .orderBy(desc(backtestRuns.createdAt));

  const dbCached = dbRows.map(rowToCached);
  const dbIds = new Set(dbCached.map((r) => r.id));

  const onlyCached = Array.from(backtestResults.values(), ({ data }) => data).filter(({ id }) => !dbIds.has(id));
  return [...onlyCached, ...dbCached];
};
