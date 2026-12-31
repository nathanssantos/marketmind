import { TIME_MS } from '../../constants';
import type { SymbolConfigLite } from './binance-futures-client';
import { isTimestampError } from './binance-errors';
import { logger } from '../../logging/logger';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const CACHE_TTL = {
  POSITIONS: 10 * TIME_MS.SECOND,
  OPEN_ORDERS: 10 * TIME_MS.SECOND,
  ALGO_ORDERS: 10 * TIME_MS.SECOND,
  SYMBOL_LEVERAGE: TIME_MS.MINUTE / 2,
  SYMBOL_CONFIG: 10 * TIME_MS.SECOND,
} as const;

interface CachedValues {
  SYMBOL_LEVERAGE: { leverage: number };
  SYMBOL_CONFIG: readonly SymbolConfigLite[];
}

const RATE_LIMIT = {
  WINDOW_MS: 60_000,
  MAX_REQUESTS: 2400,
  SAFE_THRESHOLD: 1200,
  MIN_INTERVAL_MS: 50,
  MAX_DELAY_MS: 500,
} as const;

class BinanceRateLimiter {
  private timestamps: number[] = [];
  private queue: { resolve: () => void; reject: (err: Error) => void }[] = [];
  private draining = false;

  recordRequest(): void {
    this.timestamps.push(Date.now());
  }

  getCount(): number {
    this.prune();
    return this.timestamps.length;
  }

  isOverLimit(): boolean {
    this.prune();
    return this.timestamps.length >= RATE_LIMIT.MAX_REQUESTS;
  }

  async acquireSlot(): Promise<void> {
    this.prune();

    if (this.timestamps.length < RATE_LIMIT.SAFE_THRESHOLD) {
      this.recordRequest();
      return;
    }

    if (this.timestamps.length >= RATE_LIMIT.MAX_REQUESTS) {
      return new Promise<void>((resolve, reject) => {
        this.queue.push({ resolve, reject });
        this.scheduleDrain();
      });
    }

    const delay = Math.min(
      RATE_LIMIT.MIN_INTERVAL_MS * Math.ceil((this.timestamps.length - RATE_LIMIT.SAFE_THRESHOLD) / 100),
      RATE_LIMIT.MAX_DELAY_MS
    );
    await new Promise(resolve => setTimeout(resolve, delay));
    this.recordRequest();
  }

  private prune(): void {
    const cutoff = Date.now() - RATE_LIMIT.WINDOW_MS;
    while ((this.timestamps[0] ?? cutoff) < cutoff) this.timestamps.shift();
  }

  private scheduleDrain(): void {
    if (this.draining) return;
    this.draining = true;

    const drain = () => {
      this.prune();
      if (this.queue.length === 0) {
        this.draining = false;
        return;
      }
      if (this.timestamps.length < RATE_LIMIT.SAFE_THRESHOLD) {
        const item = this.queue.shift();
        if (item) {
          this.recordRequest();
          item.resolve();
        }
      }
      setTimeout(drain, RATE_LIMIT.MIN_INTERVAL_MS);
    };

    setTimeout(drain, RATE_LIMIT.MIN_INTERVAL_MS);
  }
}

const OUTAGE_COOLDOWN_MS = 5_000;
const BAN_WITHOUT_EXPIRY_MS = 300_000;
const DEEPEST_ERROR_CAUSE = 4;
const NETWORK_ERROR_CODES = new Set([
  'ENOTFOUND', 'EADDRNOTAVAIL', 'ETIMEDOUT', 'ECONNREFUSED',
  'ENETUNREACH', 'ECONNRESET', 'EAI_AGAIN',
]);

const textOf = (error: unknown): string => {
  if (typeof error === 'string') return error;
  return error instanceof Error ? error.message : JSON.stringify(error);
};

export interface BinanceApiStats {
  timestampResyncs: number;
  ipBans: number;
  networkOutages: number;
}

export class BinanceApiCache {
  private cache = new Map<string, CacheEntry<unknown>>();
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;
  private banExpiry = 0;
  private outageExpiry = 0;
  private stats: BinanceApiStats = { timestampResyncs: 0, ipBans: 0, networkOutages: 0 };

  constructor() {
    this.cleanupInterval = setInterval(() => this.cleanup(), TIME_MS.MINUTE);
  }

  getStats(): BinanceApiStats {
    return { ...this.stats };
  }

  recordTimestampResync(): void {
    this.stats.timestampResyncs += 1;
  }

  setBanned(expiryTimestamp: number): void {
    if (this.banExpiry > 0 && Date.now() < this.banExpiry) return;
    this.banExpiry = expiryTimestamp;
    this.stats.ipBans += 1;
    logger.warn({ expiresIn: Math.ceil((expiryTimestamp - Date.now()) / 1000) }, '[BinanceApiCache] IP banned');
  }

  markNetworkOutage(error: unknown): boolean {
    const seen = new Set<unknown>();
    let current = error;
    let depth = 0;
    let detectedCode = '';
    while (current && typeof current === 'object' && !seen.has(current) && depth < DEEPEST_ERROR_CAUSE) {
      seen.add(current);
      const obj = current as Record<string, unknown>;
      const codeValue = obj['code'];
      const code = typeof codeValue === 'string' ? codeValue : '';
      if (NETWORK_ERROR_CODES.has(code)) {
        detectedCode = code;
        break;
      }
      current = obj['cause'];
      depth += 1;
    }

    if (!detectedCode) return false;

    const wasOpen = this.outageExpiry === 0 || Date.now() >= this.outageExpiry;
    this.outageExpiry = Date.now() + OUTAGE_COOLDOWN_MS;
    if (wasOpen) {
      this.stats.networkOutages += 1;
      logger.warn({ code: detectedCode, cooldownMs: OUTAGE_COOLDOWN_MS }, '[BinanceApiCache] Network outage detected — fast-failing for cooldown');
    }
    return true;
  }

  isOutage(): boolean {
    if (this.outageExpiry === 0) return false;
    if (Date.now() >= this.outageExpiry) {
      this.outageExpiry = 0;
      return false;
    }
    return true;
  }

  getOutageExpiresIn(): number {
    return this.isOutage() ? this.outageExpiry - Date.now() : 0;
  }

  isBanned(): boolean {
    if (this.banExpiry > 0 && Date.now() < this.banExpiry) return true;
    if (this.banExpiry > 0 && Date.now() >= this.banExpiry) {
      this.banExpiry = 0;
      logger.info('[BinanceApiCache] Ban expired');
    }
    return false;
  }

  getBanExpiresIn(): number {
    if (this.banExpiry > 0 && Date.now() < this.banExpiry) return this.banExpiry - Date.now();
    return 0;
  }

  private generateKey(type: string, walletId: string, extra?: string): string {
    return [type, walletId, ...(extra ? [extra] : [])].join(':');
  }

  get<Type extends keyof CachedValues>(type: Type, walletId: string, extra?: string): CachedValues[Type] | null {
    const key = this.generateKey(type, walletId, extra);
    const entry = this.cache.get(key) as CacheEntry<CachedValues[Type]> | undefined;
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.data;
  }

  set<Type extends keyof CachedValues>(type: Type, walletId: string, data: CachedValues[Type], extra?: string): void {
    const key = this.generateKey(type, walletId, extra);
    this.cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL[type] });
  }

  invalidate(type: keyof typeof CACHE_TTL, walletId: string, extra?: string): void {
    this.cache.delete(this.generateKey(type, walletId, extra));
  }

  invalidateAllVariants(type: keyof typeof CACHE_TTL, walletId: string): void {
    const prefix = `${type}:${walletId}`;
    for (const key of this.cache.keys()) {
      if (key === prefix || key.startsWith(`${prefix}:`)) this.cache.delete(key);
    }
  }

  invalidateWallet(walletId: string): void {
    for (const key of this.cache.keys()) {
      if (key.includes(`:${walletId}`)) this.cache.delete(key);
    }
  }

  private cleanup(): void {
    const now = Date.now();
    let cleaned = 0;
    for (const [key, entry] of this.cache) {
      if (now > entry.expiresAt) {
        this.cache.delete(key);
        cleaned++;
      }
    }
    if (cleaned > 0) logger.trace({ cleaned, remaining: this.cache.size }, '[BinanceApiCache] Cleanup completed');
  }

  checkAndSetBan(error: unknown): boolean {
    const msg = textOf(error);
    const lower = msg.toLowerCase();

    const isBan = lower.includes('-1003')
      || lower.includes('too many requests')
      || lower.includes('way too many requests')
      || (lower.includes('banned') && (lower.includes('ip') || lower.includes('until')))
      || /[":\s]418[,}\s"]/.test(msg);

    if (!isBan) return false;

    const banMatch = /until\s+(\d+)/.exec(msg);
    const retryMatch = /"retry-after"\s*:\s*"?(\d+)"?/.exec(msg);

    let expiry: number;
    if (banMatch?.[1]) expiry = parseInt(banMatch[1], 10);
    else if (retryMatch?.[1]) expiry = Date.now() + parseInt(retryMatch[1], 10) * 1000;
    else expiry = Date.now() + BAN_WITHOUT_EXPIRY_MS;

    this.setBanned(expiry);
    return true;
  }

  stop(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    this.cache.clear();
  }
}

export const binanceApiCache = new BinanceApiCache();
export const binanceRateLimiter = new BinanceRateLimiter();

export class BinanceIpBannedError extends Error {
  constructor(waitSeconds: number) {
    super(`IP banned by Binance. Try again in ${waitSeconds} seconds.`);
    this.name = 'BinanceIpBannedError';
  }
}

export class BinanceNetworkOutageError extends Error {
  constructor() {
    super('Binance network unreachable — backing off briefly.');
    this.name = 'BinanceNetworkOutageError';
  }
}

export async function guardBinanceCall<T>(fn: () => Promise<T>): Promise<T> {
  if (binanceApiCache.isBanned()) {
    const waitSeconds = Math.ceil(binanceApiCache.getBanExpiresIn() / 1000);
    throw new BinanceIpBannedError(waitSeconds);
  }
  if (binanceApiCache.isOutage()) {
    throw new BinanceNetworkOutageError();
  }

  await binanceRateLimiter.acquireSlot();

  try {
    return await fn();
  } catch (error) {
    if (isTimestampError(error)) {
      try {
        binanceApiCache.recordTimestampResync();
        const { refreshBinanceTimeOffset } = await import('./binance-time-sync');
        await refreshBinanceTimeOffset();
        logger.warn('[binance-api-cache] -1021 timestamp skew — re-synced offset, retrying once');
        return await fn();
      } catch (retryError) {
        binanceApiCache.checkAndSetBan(retryError);
        binanceApiCache.markNetworkOutage(retryError);
        throw retryError;
      }
    }
    binanceApiCache.checkAndSetBan(error);
    binanceApiCache.markNetworkOutage(error);
    throw error;
  }
}
