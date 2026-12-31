import { alignToIntervalStart, INTERVAL_MS } from '@marketmind/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { klines } from '../../db/schema';
import { binanceFuturesKlineStreamService } from '../../services/binance/binance-kline-stream';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser } from '../helpers/test-fixtures';

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class StubClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
  }
  class StubWebsocketClient {
    on = vi.fn();
    closeAll = vi.fn();
    subscribeKlines = vi.fn();
    subscribeSpotKline = vi.fn();
    unsubscribe = vi.fn();
  }
  return { ...actual, USDMClient: StubClient, MainClient: StubClient, WebsocketClient: StubWebsocketClient };
});

vi.mock('../../services/kline-maintenance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/kline-maintenance')>()),
  getKlineMaintenance: () => ({ forceCheckSymbol: vi.fn().mockResolvedValue({ gapsFilled: 0, corruptedFixed: 0 }) }),
}));

const SYMBOL = 'BTCUSDT';
const INTERVAL = '1h' as const;
const MARKET_TYPE = 'FUTURES' as const;
const CANDLE_MS = INTERVAL_MS[INTERVAL];
const LISTED_CANDLES = 50;
const STORED_CANDLES = 60;
const CANDLES_NOT_STORED_WHILE_THE_CHART_WAS_CLOSED = 10;
const HOLE_STARTS_CANDLES_AGO = 30;
const CANDLES_IN_THE_HOLE = 5;
const CHART = { symbol: SYMBOL, interval: INTERVAL, marketType: MARKET_TYPE } as const;

type Caller = ReturnType<typeof createAuthenticatedCaller>;

const candleValues = { open: '50000', high: '50500', low: '49500', close: '50200', volume: '1000' };

const exchangeCandlesFrom = (url: string): unknown[][] => {
  const params = new URL(url).searchParams;
  const firstOpenTime = Math.ceil(Number(params.get('startTime')) / CANDLE_MS) * CANDLE_MS;
  const limit = Number(params.get('limit'));
  const candles: unknown[][] = [];
  for (let openTime = firstOpenTime; openTime <= Date.now() && candles.length < limit; openTime += CANDLE_MS) {
    candles.push([
      openTime,
      candleValues.open,
      candleValues.high,
      candleValues.low,
      candleValues.close,
      candleValues.volume,
      openTime + CANDLE_MS - 1,
      '50000000',
      5000,
      '500',
      '25000000',
      '0',
    ]);
  }
  return candles;
};

const lastClosedOpenTime = (): number => alignToIntervalStart(Date.now(), INTERVAL) - CANDLE_MS;

const storeCandles = async (candlesAgo: number[]): Promise<void> => {
  const newest = lastClosedOpenTime();
  await getTestDatabase().insert(klines).values(
    candlesAgo.map((ago) => {
      const openTime = newest - ago * CANDLE_MS;
      return {
        symbol: SYMBOL,
        interval: INTERVAL,
        marketType: MARKET_TYPE,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + CANDLE_MS - 1),
        ...candleValues,
      };
    }),
  );
};

const candlesAgoBetween = (oldest: number, newest: number): number[] =>
  Array.from({ length: oldest - newest + 1 }, (_, index) => oldest - index);

const openTimesListedBy = async (caller: Caller): Promise<number[]> => {
  const series = await caller.kline.list({ ...CHART, limit: LISTED_CANDLES });
  return series.map((kline) => new Date(kline.openTime).getTime());
};

const stepsBetween = (openTimes: number[]): number[] =>
  openTimes.slice(1).map((openTime, index) => openTime - openTimes[index]!);

describe('listing the candles of a chart', () => {
  let caller: Caller;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => new Response(JSON.stringify(exchangeCandlesFrom(String(input))))));
    const { user, session } = await createAuthenticatedUser();
    caller = createAuthenticatedCaller(user, session);
  });

  afterEach(() => {
    binanceFuturesKlineStreamService.stop();
    vi.unstubAllGlobals();
  });

  it('returns a series with no hole when the chart is opened again after its candles stopped being stored', async () => {
    const newestStored = CANDLES_NOT_STORED_WHILE_THE_CHART_WAS_CLOSED;
    await storeCandles(candlesAgoBetween(newestStored + STORED_CANDLES - 1, newestStored));
    const lastClosed = lastClosedOpenTime();

    const openTimes = await openTimesListedBy(caller);

    expect(openTimes).toHaveLength(LISTED_CANDLES);
    expect(new Set(stepsBetween(openTimes))).toEqual(new Set([CANDLE_MS]));
    expect(openTimes[openTimes.length - 1]).toBeGreaterThanOrEqual(lastClosed);
  });

  it('returns a series with no hole when a stretch in the middle was never stored', async () => {
    const holeEnds = HOLE_STARTS_CANDLES_AGO - CANDLES_IN_THE_HOLE + 1;
    await storeCandles([
      ...candlesAgoBetween(STORED_CANDLES - 1, HOLE_STARTS_CANDLES_AGO + 1),
      ...candlesAgoBetween(holeEnds - 1, 0),
    ]);
    const lastClosed = lastClosedOpenTime();

    const openTimes = await openTimesListedBy(caller);

    expect(openTimes).toHaveLength(LISTED_CANDLES);
    expect(new Set(stepsBetween(openTimes))).toEqual(new Set([CANDLE_MS]));
    expect(openTimes[openTimes.length - 1]).toBeGreaterThanOrEqual(lastClosed);
  });

  it('takes no hold on the kline stream', async () => {
    await storeCandles(candlesAgoBetween(STORED_CANDLES - 1, 0));

    await openTimesListedBy(caller);

    expect(binanceFuturesKlineStreamService.getActiveSubscriptions()).toEqual([]);
  });

  it('leaves the stream unheld once a chart that listed and subscribed has unsubscribed', async () => {
    await storeCandles(candlesAgoBetween(STORED_CANDLES - 1, 0));
    await openTimesListedBy(caller);

    await caller.kline.subscribeStream(CHART);
    expect(binanceFuturesKlineStreamService.getActiveSubscriptions()).toEqual([{ symbol: SYMBOL, interval: INTERVAL, clients: 1 }]);

    await caller.kline.unsubscribeStream(CHART);
    expect(binanceFuturesKlineStreamService.getActiveSubscriptions()).toEqual([]);
  });
});
