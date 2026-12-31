import { and, desc, eq, gte, lt } from 'drizzle-orm';
import { TIME_MS } from '@marketmind/types';
import { INDICATOR_CACHE, INDICATOR_HISTORY } from '../../constants';
import { db } from '../../db';
import { indicatorHistory } from '../../db/schema';
import { KeyedCache } from '../../utils/cache';
import { logger } from '../../logging/logger';

export type IndicatorType = 'ADX' | 'ALTCOIN_SEASON' | 'ORDER_BOOK_IMBALANCE';

interface IndicatorDataPoint {
  value: number;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

export interface IndicatorHistoryResult {
  current: number | null;
  history: IndicatorDataPoint[];
  change24h: number | null;
}

export class IndicatorHistoryService {
  private cache = new KeyedCache<IndicatorHistoryResult>(INDICATOR_CACHE.INDICATOR_HISTORY_TTL);

  async saveIndicatorValue(
    indicatorType: IndicatorType,
    value: number,
    metadata?: Record<string, unknown>
  ): Promise<void> {
    try {
      await db.insert(indicatorHistory).values({
        indicatorType,
        value: value.toString(),
        metadata: metadata ? JSON.stringify(metadata) : null,
        recordedAt: new Date(),
      });

      this.cache.delete(indicatorType);

      logger.trace({
        indicatorType,
        value: value.toFixed(2),
      }, '[IndicatorHistory] Value saved');
    } catch (error) {
      logger.error({ error, indicatorType }, '[IndicatorHistory] Failed to save value');
    }
  }

  async pruneOldValues(): Promise<void> {
    const cutoff = new Date(Date.now() - INDICATOR_HISTORY.RETENTION_DAYS * TIME_MS.DAY);
    try {
      await db.delete(indicatorHistory).where(lt(indicatorHistory.recordedAt, cutoff));
    } catch (error) {
      logger.error({ error }, '[IndicatorHistory] Failed to prune old values');
    }
  }

  async getIndicatorHistory(
    indicatorType: IndicatorType,
    days: number = INDICATOR_HISTORY.DEFAULT_DAYS
  ): Promise<IndicatorHistoryResult> {
    const cached = this.cache.get(indicatorType);

    if (cached) return cached;

    const now = Date.now();

    try {
      const cutoffDate = new Date(now - days * TIME_MS.DAY);

      const records = await db
        .select({
          value: indicatorHistory.value,
          metadata: indicatorHistory.metadata,
          recordedAt: indicatorHistory.recordedAt,
        })
        .from(indicatorHistory)
        .where(
          and(
            eq(indicatorHistory.indicatorType, indicatorType),
            gte(indicatorHistory.recordedAt, cutoffDate)
          )
        )
        .orderBy(desc(indicatorHistory.recordedAt))
        .limit(INDICATOR_HISTORY.MAX_RECORDS);

      const history: IndicatorDataPoint[] = records
        .map((r) => ({
          value: parseFloat(r.value),
          timestamp: r.recordedAt.getTime(),
          metadata: r.metadata ? JSON.parse(r.metadata) as Record<string, unknown> : undefined,
        }))
        .reverse();

      const current = history.at(-1)?.value ?? null;

      let change24h: number | null = null;
      if (history.length > 1) {
        const oneDayAgo = now - TIME_MS.DAY;
        const oldValue = history.find((h) => h.timestamp <= oneDayAgo);
        if (oldValue && current !== null) {
          change24h = current - oldValue.value;
        }
      }

      const result: IndicatorHistoryResult = {
        current,
        history,
        change24h,
      };

      this.cache.set(indicatorType, result);
      return result;
    } catch (error) {
      logger.error({ error, indicatorType }, '[IndicatorHistory] Failed to get history');
      return { current: null, history: [], change24h: null };
    }
  }

  clearCache(): void {
    this.cache.clear();
  }
}

let indicatorHistoryService: IndicatorHistoryService | null = null;

export const getIndicatorHistoryService = (): IndicatorHistoryService => {
  indicatorHistoryService ??= new IndicatorHistoryService();
  return indicatorHistoryService;
};
