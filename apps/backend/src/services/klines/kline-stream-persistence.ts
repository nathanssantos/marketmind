import type { TimeInterval, MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { binanceApiCache, binanceRateLimiter } from '../binance/binance-api-cache';
import type { KlineUpdate } from '../binance/binance-kline-stream';
import { isCustomSymbol } from '../custom-symbols/custom-symbol-registry';
import { BINANCE_KLINES_URL, readBinanceKlines, type BinanceKline } from './binance-klines';
import { compareOHLC, validateStreamedKline } from './kline-validator';
import { inSeries, type StoredKline } from './stored-klines';

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_IP_BANNED = 418;
const MARKET_LABEL: Record<MarketType, string> = { SPOT: '', FUTURES: 'futures ' };

export class ReconnectionGuard {
  private isInGracePeriod = false;
  private readonly GRACE_PERIOD_MS = 10 * 1000;

  onReconnect(marketType: MarketType): void {
    this.isInGracePeriod = true;

    logger.warn({ marketType }, 'WebSocket reconnected - entering grace period (10s)');

    setTimeout(() => {
      this.isInGracePeriod = false;
      logger.trace({ marketType }, 'Grace period ended - resuming normal kline persistence');

      void this.triggerPostReconnectionCheck();
    }, this.GRACE_PERIOD_MS);
  }

  shouldPersistKline(): boolean {
    return !this.isInGracePeriod;
  }

  private async triggerPostReconnectionCheck(): Promise<void> {
    const { getKlineMaintenance } = await import('../kline-maintenance');
    const maintenance = getKlineMaintenance();
    await maintenance.checkAfterReconnection();
  }
}

const fetchClosedKline = async ({ symbol, interval, openTime }: KlineUpdate, marketType: MarketType): Promise<BinanceKline | null> => {
  try {
    if (binanceApiCache.isBanned() || binanceRateLimiter.isOverLimit()) return null;

    binanceRateLimiter.recordRequest();
    const response = await fetch(`${BINANCE_KLINES_URL[marketType]}?symbol=${symbol}&interval=${interval}&startTime=${openTime}&limit=1`);
    if (response.status === HTTP_IP_BANNED || response.status === HTTP_TOO_MANY_REQUESTS) {
      binanceApiCache.checkAndSetBan(await response.text());
      return null;
    }
    if (!response.ok) return null;

    const [kline] = await readBinanceKlines(response);
    if (!kline) return null;
    if (kline.openTime !== openTime) {
      logger.warn({
        symbol,
        interval,
        marketType,
        requestedTime: new Date(openTime).toISOString(),
        returnedTime: new Date(kline.openTime).toISOString(),
        diffMs: kline.openTime - openTime,
      }, 'REST API returned kline for different timestamp - rejecting to prevent data corruption');
      return null;
    }
    return kline;
  } catch {
    return null;
  }
};

export const parseKlineMessage = (data: unknown, marketType: MarketType): KlineUpdate | null => {
  if (typeof data !== 'object' || data === null) return null;

  const message = data as Record<string, unknown>;

  if (message['e'] !== 'kline' || typeof message['k'] !== 'object') return null;

  const klineData = message['k'] as Record<string, unknown>;

  return {
    symbol: klineData['s'] as string,
    interval: klineData['i'] as string,
    marketType,
    openTime: klineData['t'] as number,
    closeTime: klineData['T'] as number,
    open: klineData['o'] as string,
    high: klineData['h'] as string,
    low: klineData['l'] as string,
    close: klineData['c'] as string,
    volume: klineData['v'] as string,
    quoteVolume: klineData['q'] as string,
    trades: klineData['n'] as number,
    takerBuyBaseVolume: klineData['V'] as string,
    takerBuyQuoteVolume: klineData['Q'] as string,
    isClosed: klineData['x'] as boolean,
    timestamp: Date.now(),
  };
};

const chooseKlineToStore = async (
  update: KlineUpdate,
  marketType: MarketType,
  existing: StoredKline | undefined,
): Promise<BinanceKline | null> => {
  if (isCustomSymbol(update.symbol)) return update;

  const { symbol, interval } = update;
  const openTime = new Date(update.openTime).toISOString();
  const restKline = await fetchClosedKline(update, marketType);
  if (restKline) {
    const { hasMismatch, mismatchFields, ws, rest } = compareOHLC(update, restKline);
    if (!hasMismatch) return update;
    logger.warn({ symbol, interval, openTime, mismatchFields: mismatchFields.join(', '), ws, rest }, 'WebSocket data differs from REST API, using REST data');
    return restKline;
  }

  const { isValid, reason } = validateStreamedKline(update, existing);
  if (isValid) return update;
  logger.warn(
    { symbol, interval, openTime, wsVolume: update.volume, reason },
    `Suspicious ${MARKET_LABEL[marketType]}kline data and REST API unavailable - SKIPPING save to prevent corruption`,
  );
  return null;
};

const storeClosedKline = async (update: KlineUpdate, marketType: MarketType): Promise<void> => {
  const series = { symbol: update.symbol, interval: update.interval as TimeInterval, marketType };
  const openTime = new Date(update.openTime);
  const isThisKline = and(...inSeries(series), eq(klines.openTime, openTime));

  const existing = await db.query.klines.findFirst({ where: isThisKline });
  const chosen = await chooseKlineToStore(update, marketType, existing);
  if (!chosen) return;

  const { open, high, low, close, volume, closeTime, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume } = chosen;
  const row = {
    ...series, openTime, open, high, low, close, volume, closeTime: new Date(closeTime), quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume,
  };
  if (existing) await db.update(klines).set(row).where(isThisKline);
  else await db.insert(klines).values(row);
};

export const persistKline = async (update: KlineUpdate, reconnectionGuard: ReconnectionGuard, marketType: MarketType): Promise<void> => {
  const { symbol, interval } = update;
  try {
    if (!update.isClosed) {
      logger.warn(
        { symbol, interval, openTime: new Date(update.openTime).toISOString() },
        `! CRITICAL: Attempted to persist an OPEN ${MARKET_LABEL[marketType]}candle - This should NEVER happen!`,
      );
      return;
    }

    if (!reconnectionGuard.shouldPersistKline()) {
      logger.trace(
        { symbol, interval, openTime: new Date(update.openTime).toISOString() },
        `Skipping ${marketType === 'FUTURES' ? 'FUTURES ' : ''}persistence during grace period`,
      );
      return;
    }

    await storeClosedKline(update, marketType);
  } catch (error) {
    logger.error({ symbol, interval, error: serializeError(error) }, `Error persisting ${MARKET_LABEL[marketType]}kline to database`);
  }
};
