import { INTERVAL_MS, type TimeInterval, type Kline, type TradingSetup } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { klines } from '../../db/schema';
import { CacheManager } from '../../services/auto-trading/cache-manager';
import type { ActiveWatcher, FilterValidatorConfig } from '../../services/auto-trading/types';
import { FilterValidator } from '../../services/auto-trading/validation/filter-validator';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { logger } from '../../logging/logger';
import { WatcherLogBuffer } from '../../services/auto-trading/watcher-batch-logger';
import { storedCandleChecksStarted } from '../helpers/stored-candle-checks';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class StubClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
  }
  return { ...actual, USDMClient: StubClient, MainClient: StubClient };
});

const NOW = Date.UTC(2026, 5, 10, 13, 30);
const WATCHED_INTERVAL = '1h';
const STORED_CANDLES = 300;
const CANDLES_SINCE_THE_LAST_STORED = 100;
const FALLING_FROM = 3000;
const FALL_PER_CANDLE = 5;
const RISING_FROM = 5000;
const RISE_PER_CANDLE = 10;
const htfRequestFor = (symbol: string) => ({ symbol, interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' }) as const;

const lastClosedOpenTime = (interval: TimeInterval): number =>
  Math.floor(NOW / INTERVAL_MS[interval]) * INTERVAL_MS[interval] - INTERVAL_MS[interval];
const newestStoredOpenTime = (interval: TimeInterval): number =>
  lastClosedOpenTime(interval) - CANDLES_SINCE_THE_LAST_STORED * INTERVAL_MS[interval];
const priceOnTheExchange = (openTime: number, interval: TimeInterval): number => {
  const candlesSinceStored = (openTime - newestStoredOpenTime(interval)) / INTERVAL_MS[interval];
  if (candlesSinceStored > 0) return RISING_FROM + candlesSinceStored * RISE_PER_CANDLE;
  return FALLING_FROM - (STORED_CANDLES - 1 + candlesSinceStored) * FALL_PER_CANDLE;
};

const exchangeCandlesFrom = (url: string): unknown[][] => {
  const params = new URL(url).searchParams;
  const interval = params.get('interval') as TimeInterval;
  const candleMs = INTERVAL_MS[interval];
  const listedAt = newestStoredOpenTime(interval) - (STORED_CANDLES - 1) * candleMs;
  const candles: unknown[][] = [];
  const firstOpenTime = Math.max(listedAt, Math.ceil(Number(params.get('startTime')) / candleMs) * candleMs);
  for (let openTime = firstOpenTime; openTime <= Date.now() && candles.length < Number(params.get('limit')); openTime += candleMs) {
    const price = priceOnTheExchange(openTime, interval);
    candles.push([openTime, String(price), String(price + 1), String(price - 1), String(price), '7', openTime + candleMs - 1, '1', 5, '1', '1', '0']);
  }
  return candles;
};

const storeFallingCandles = (symbol: string, interval: TimeInterval) =>
  getTestDatabase().insert(klines).values(
    Array.from({ length: STORED_CANDLES }, (_, ago) => {
      const openTime = newestStoredOpenTime(interval) - ago * INTERVAL_MS[interval];
      const price = priceOnTheExchange(openTime, interval);
      return {
        symbol, interval, marketType: 'FUTURES' as const,
        openTime: new Date(openTime), closeTime: new Date(openTime + INTERVAL_MS[interval] - 1),
        open: String(price), high: String(price + 1), low: String(price - 1), close: String(price), volume: '7',
      };
    }),
  );

interface WatchedOn {
  symbol?: string;
  exchange?: ActiveWatcher['exchange'];
}

const watcherOn = ({ symbol = 'ETHUSDT', exchange = 'BINANCE' }: WatchedOn): ActiveWatcher => ({
  walletId: 'wallet', userId: 'user', symbol, interval: WATCHED_INTERVAL, marketType: 'FUTURES', exchange,
  enabledStrategies: [], stopTimer: () => {}, lastProcessedTime: NOW, isManual: true,
});

const LONG_ENTRY = { type: 'test-setup', direction: 'LONG', openTime: NOW, entryPrice: RISING_FROM } as TradingSetup;

const SIGNAL_CANDLE = {
  openTime: lastClosedOpenTime(WATCHED_INTERVAL),
  closeTime: lastClosedOpenTime(WATCHED_INTERVAL) + INTERVAL_MS[WATCHED_INTERVAL] - 1,
} as Kline;

const FILTERS: Array<[string, Partial<FilterValidatorConfig>, string, TimeInterval]> = [
  ['higher timeframe trend', { useMtfFilter: true }, 'ETHUSDT', '4h'],
  ['BTC correlation', { useBtcCorrelationFilter: true }, 'BTCUSDT', WATCHED_INTERVAL],
];

describe('the candles an entry filter decides with', () => {
  let exchange: ReturnType<typeof vi.fn>;
  let cache: CacheManager;

  const storedCandleChecks = () => vi.mocked(getKlineMaintenance().forceCheckSymbol);
  const storedCandleChecksDone = async (): Promise<void> => {
    await storedCandleChecksStarted();
    await Promise.allSettled(storedCandleChecks().mock.results.map((result) => result.value as Promise<unknown>));
  };

  const allowsLong = async (filter: Partial<FilterValidatorConfig>, on: WatchedOn = {}): Promise<boolean> => {
    const validator = new FilterValidator({
      getBtcKlines: (interval, marketType) => cache.getBtcKlines(interval, marketType),
      getHtfKlines: (request) => cache.getHtfKlines(request),
      getCachedFundingRate: async () => null,
    });
    const logBuffer = new WatcherLogBuffer('watcher', 'ETHUSDT', WATCHED_INTERVAL, 'FUTURES');
    const result = await validator.validateFilters(watcherOn(on), LONG_ENTRY, filter as FilterValidatorConfig, [SIGNAL_CANDLE], [], logBuffer);
    return result.passed;
  };

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    exchange = vi.fn(async (url: unknown) => new Response(JSON.stringify(exchangeCandlesFrom(String(url)))));
    vi.stubGlobal('fetch', exchange);
    vi.spyOn(logger, 'warn');
    vi.spyOn(getKlineMaintenance(), 'forceCheckSymbol');
    cache = new CacheManager();
  });

  afterEach(async () => {
    await storedCandleChecksDone();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(FILTERS)('are current for the %s filter when nothing kept them current', async (_, filter, symbol, interval) => {
    await storeFallingCandles(symbol, interval);

    expect(await allowsLong(filter)).toBe(true);
  });

  it.each(FILTERS)('are not used by the %s filter when they are old and the exchange refuses, and the log says so', async (_, filter, symbol, interval) => {
    await storeFallingCandles(symbol, interval);
    exchange.mockImplementation(async () => new Response('{}', { status: 400 }));

    expect(await allowsLong(filter)).toBe(false);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        symbol,
        interval,
        newestStoredCloseTime: new Date(newestStoredOpenTime(interval) + INTERVAL_MS[interval] - 1).toISOString(),
      }),
      expect.stringContaining('Could not fill'),
    );
  });

  it.each(FILTERS.flatMap(([name, filter, symbol, interval]) => [
    { name, filter, symbol, interval, behind: 1, decides: true },
    { name, filter, symbol, interval, behind: 2, decides: false },
  ]))('decide the $name filter $behind candle(s) behind when the exchange refuses: $decides', async ({ filter, symbol, interval, behind, decides }) => {
    await getTestDatabase().insert(klines).values(
      Array.from({ length: STORED_CANDLES }, (_, ago) => {
        const openTime = lastClosedOpenTime(interval) - (behind + ago) * INTERVAL_MS[interval];
        const price = RISING_FROM - ago * RISE_PER_CANDLE;
        return {
          symbol, interval, marketType: 'FUTURES' as const,
          openTime: new Date(openTime), closeTime: new Date(openTime + INTERVAL_MS[interval] - 1),
          open: String(price), high: String(price + 1), low: String(price - 1), close: String(price), volume: '7',
        };
      }),
    );
    exchange.mockImplementation(async () => new Response('{}', { status: 400 }));

    expect(await allowsLong(filter)).toBe(decides);
  });

  it('are never asked of Binance for an Interactive Brokers watcher', async () => {
    await storeFallingCandles('ETHUSDT', '4h');

    expect(await allowsLong({ useMtfFilter: true }, { exchange: 'INTERACTIVE_BROKERS' })).toBe(false);

    expect(exchange).not.toHaveBeenCalled();
    await storedCandleChecksStarted();
    expect(storedCandleChecks()).not.toHaveBeenCalled();
  });

  it('are asked of the exchange once while the cache holds them', async () => {
    await storeFallingCandles('SOLUSDT', '4h');

    await cache.getHtfKlines(htfRequestFor('SOLUSDT'));
    await storedCandleChecksDone();
    const callsForTheFirstRead = exchange.mock.calls.length;
    await cache.getHtfKlines(htfRequestFor('SOLUSDT'));

    expect(callsForTheFirstRead).toBeGreaterThan(0);
    expect(exchange).toHaveBeenCalledTimes(callsForTheFirstRead);
  });

  it('are decided on without waiting for the check of the stored ones', async () => {
    await storeFallingCandles('XRPUSDT', '4h');
    storedCandleChecks().mockReturnValueOnce(new Promise(() => {}));

    expect(await allowsLong({ useMtfFilter: true }, { symbol: 'XRPUSDT' })).toBe(true);

    await storedCandleChecksStarted();
    expect(storedCandleChecks()).toHaveBeenCalledTimes(1);
    storedCandleChecks().mockClear();
  });

  it('show an earlier partial candle on the first read, are corrected behind it, and are checked once per series', async () => {
    await storeFallingCandles('ADAUSDT', '4h');
    const partialOpenTime = newestStoredOpenTime('4h');
    const partial = and(eq(klines.symbol, 'ADAUSDT'), eq(klines.openTime, new Date(partialOpenTime)));
    await getTestDatabase().update(klines).set({ close: '1', volume: '1' }).where(partial);
    const closeRead = async () =>
      parseFloat(String((await cache.getHtfKlines(htfRequestFor('ADAUSDT'))).find((kline) => kline.openTime === partialOpenTime)?.close));

    expect(await closeRead()).toBe(1);
    await storedCandleChecksDone();
    cache.clearAll();
    expect(await closeRead()).toBe(priceOnTheExchange(partialOpenTime, '4h'));

    await storedCandleChecksStarted();
    expect(storedCandleChecks()).toHaveBeenCalledTimes(1);
  });
});
