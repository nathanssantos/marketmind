import { alignToIntervalStart, getNextOpenTime, type TimeInterval, type Kline, type MarketType } from '@marketmind/types';
import { and, desc, eq } from 'drizzle-orm';
import { AUTO_TRADING_CACHE } from '../../constants';
import { db } from '../../db';
import { autoTradingConfig, klines } from '../../db/schema';
import { mapDbKlineToApi } from '../../utils/kline-mapper';
import { EXTERNAL_KLINES_NEEDED } from '../filters/external-klines';
import type { StoredSeries } from '../klines/stored-candle-repair';
import { readFilledKlines } from './entry-filter-klines';
import { SharedReadCache } from './shared-read-cache';
import type { CacheEntry, ConfigCacheStats, HtfKlinesRequest } from './types';

const CACHE_TTL_MS = AUTO_TRADING_CACHE.DEFAULT_TTL_MS;
const CONFIG_CACHE_TTL_MS = AUTO_TRADING_CACHE.CONFIG_TTL_MS;
const FUNDING_CACHE_TTL_MS = AUTO_TRADING_CACHE.FUNDING_RATE_TTL_MS;
const FORMING_KLINE = 1;
const KLINES_READ = EXTERNAL_KLINES_NEEDED + FORMING_KLINE;
const BTC_SYMBOL = 'BTCUSDT';

const newestStoredKlines = async ({ symbol, interval, marketType }: StoredSeries, limit: number): Promise<Kline[]> => {
  const rows = await db.query.klines.findMany({
    where: and(
      eq(klines.symbol, symbol),
      eq(klines.interval, interval),
      eq(klines.marketType, marketType)
    ),
    orderBy: [desc(klines.openTime)],
    limit,
  });

  rows.reverse();
  return rows.map((row) => ({ symbol: row.symbol, interval: row.interval as TimeInterval, ...mapDbKlineToApi(row) }));
};

const nextCloseOf = (held: Kline[], interval: TimeInterval): number => {
  const newest = held[held.length - 1];
  if (!newest) return 0;

  const nextOpenTime = getNextOpenTime(newest.openTime, interval);
  return Date.now() < nextOpenTime ? nextOpenTime : getNextOpenTime(nextOpenTime, interval);
};

export class CacheManager {
  private klinesCache = new SharedReadCache<Kline[]>();
  private fundingRateCache = new SharedReadCache<number | null>();
  private configCache = new Map<string, CacheEntry<typeof autoTradingConfig.$inferSelect>>();
  private configCacheMetrics = { hits: 0, misses: 0, preloads: 0 };

  isCacheValid<T>(cache: CacheEntry<T> | undefined, ttlMs: number = CACHE_TTL_MS): cache is CacheEntry<T> {
    if (!cache) return false;
    return Date.now() - cache.timestamp < ttlMs;
  }

  getBtcKlines(interval: string, marketType: MarketType = 'FUTURES'): Promise<Kline[]> {
    return this.getHtfKlines({ symbol: BTC_SYMBOL, interval, marketType, exchange: 'BINANCE' });
  }

  getHtfKlines({ exchange, ...series }: HtfKlinesRequest): Promise<Kline[]> {
    const read = () => newestStoredKlines(series, KLINES_READ);
    return this.readThrough(series, () =>
      exchange === 'BINANCE' ? readFilledKlines({ series, targetCount: KLINES_READ, read }) : read(),
    );
  }

  private readThrough({ symbol, interval, marketType }: StoredSeries, read: () => Promise<Kline[]>): Promise<Kline[]> {
    return this.klinesCache.get({
      key: `${symbol}-${interval}-${marketType}`,
      period: alignToIntervalStart(Date.now(), interval as TimeInterval),
      read,
      expiresAt: (held) => nextCloseOf(held, interval as TimeInterval),
    });
  }

  getFundingRate(symbol: string, read: () => Promise<number | null>): Promise<number | null> {
    const period = Math.floor(Date.now() / FUNDING_CACHE_TTL_MS);
    return this.fundingRateCache.get({
      key: symbol,
      period,
      read,
      expiresAt: (rate) => (rate === null ? 0 : (period + 1) * FUNDING_CACHE_TTL_MS),
    });
  }

  async getCachedConfig(walletId: string, _userId?: string): Promise<typeof autoTradingConfig.$inferSelect | null> {
    const cached = this.configCache.get(walletId);

    if (this.isCacheValid(cached, CONFIG_CACHE_TTL_MS)) {
      this.configCacheMetrics.hits++;
      return cached.data;
    }

    this.configCacheMetrics.misses++;

    const [config] = await db
      .select()
      .from(autoTradingConfig)
      .where(eq(autoTradingConfig.walletId, walletId))
      .limit(1);

    if (config) {
      this.configCache.set(walletId, { data: config, timestamp: Date.now() });
    }

    return config ?? null;
  }

  preloadConfigs(configs: (typeof autoTradingConfig.$inferSelect)[]): void {
    for (const config of configs) {
      this.configCache.set(config.walletId, { data: config, timestamp: Date.now() });
      this.configCacheMetrics.preloads++;
    }
  }

  invalidateConfig(walletId: string): void {
    this.configCache.delete(walletId);
  }

  clearAll(): void {
    this.klinesCache.clear();
    this.fundingRateCache.clear();
    this.configCache.clear();
  }

  getConfigCacheStats(): ConfigCacheStats {
    const { hits, misses, preloads } = this.configCacheMetrics;
    const total = hits + misses;
    return { size: this.configCache.size, hits, misses, preloads, hitRate: total > 0 ? hits / total : 0 };
  }
}

