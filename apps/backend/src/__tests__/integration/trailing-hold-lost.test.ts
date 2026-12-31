import { INTERVAL_MS } from '@marketmind/types';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { klines } from '../../db/schema';
import { binanceFuturesKlineStreamService } from '../../services/binance/binance-kline-stream';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { TrailingStopKlineHolds } from '../../services/trailing-stop/trailing-stop-kline-holds';
import type { TrailingKlineStream } from '../../services/trailing-stop/trailing-stop-klines';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { storedCandleChecksStarted } from '../helpers/stored-candle-checks';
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

const CHART = { symbol: 'ETHUSDT', interval: '1h', marketType: 'FUTURES' } as const;
const READ: TrailingKlineStream[] = [{ exchange: 'BINANCE', ...CHART }];
const CANDLE_MS = INTERVAL_MS[CHART.interval];
const NOW = Date.UTC(2026, 5, 10, 13, 30);
const FORMING_OPEN_TIME = Date.UTC(2026, 5, 10, 13);
const LISTED_AT = FORMING_OPEN_TIME - 200 * CANDLE_MS;

const exchangeCandlesFrom = (url: string): unknown[][] => {
  const params = new URL(url).searchParams;
  const candles: unknown[][] = [];
  const firstOpenTime = Math.max(LISTED_AT, Math.ceil(Number(params.get('startTime')) / CANDLE_MS) * CANDLE_MS);
  for (let openTime = firstOpenTime; openTime <= Date.now() && candles.length < Number(params.get('limit')); openTime += CANDLE_MS) {
    candles.push([openTime, '100', '101', '99', '100', '7', openTime + CANDLE_MS - 1, '1', 5, '1', '1', '0']);
  }
  return candles;
};

const heldStreams = () => binanceFuturesKlineStreamService.getActiveSubscriptions();
const heldBy = (clients: number) => [{ symbol: CHART.symbol, interval: CHART.interval, clients }];

const storedCandleChecksDone = async (): Promise<void> => {
  await storedCandleChecksStarted();
  await Promise.all(vi.mocked(getKlineMaintenance().forceCheckSymbol).mock.results.map((result) => result.value));
};

const newestStoredOpenTime = async (): Promise<number | undefined> => {
  const [newest] = await getTestDatabase().select().from(klines)
    .where(and(eq(klines.symbol, CHART.symbol), eq(klines.interval, CHART.interval)))
    .orderBy(desc(klines.openTime)).limit(1);
  return newest?.openTime.getTime();
};

describe('a trailing hold released by a client that never took it', () => {
  let releaseWithoutHolding: () => Promise<unknown>;
  let holds: TrailingStopKlineHolds;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => new Response(JSON.stringify(exchangeCandlesFrom(String(url))))));
    vi.spyOn(getKlineMaintenance(), 'forceCheckSymbol');
    const { user, session } = await createAuthenticatedUser();
    const caller = createAuthenticatedCaller(user, session);
    releaseWithoutHolding = () => caller.kline.unsubscribeStream(CHART);
    holds = new TrailingStopKlineHolds();
    await holds.reconcile(READ);
  });

  afterEach(async () => {
    await storedCandleChecksDone();
    vi.restoreAllMocks();
    binanceFuturesKlineStreamService.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is taken again on the next pass, once', async () => {
    await releaseWithoutHolding();
    expect(heldStreams()).toEqual([]);

    await holds.reconcile(READ);
    await holds.reconcile(READ);

    expect(heldStreams()).toEqual(heldBy(1));
  });

  it('gets the candles that closed while it was lost', async () => {
    expect(await newestStoredOpenTime()).toBe(FORMING_OPEN_TIME - CANDLE_MS);
    await releaseWithoutHolding();
    vi.setSystemTime(NOW + 2 * CANDLE_MS);

    await holds.reconcile(READ);

    expect(await newestStoredOpenTime()).toBe(FORMING_OPEN_TIME + CANDLE_MS);
  });

  it('is taken again on the first pass after the holder that hid the loss leaves', async () => {
    binanceFuturesKlineStreamService.subscribe(CHART.symbol, CHART.interval);
    await releaseWithoutHolding();
    await holds.reconcile(READ);
    expect(heldStreams()).toEqual(heldBy(1));

    binanceFuturesKlineStreamService.unsubscribe(CHART.symbol, CHART.interval);
    expect(heldStreams()).toEqual([]);
    await holds.reconcile(READ);

    expect(heldStreams()).toEqual(heldBy(1));
  });

  it('has a partial candle stored earlier corrected after it is taken', async () => {
    const partial = and(eq(klines.symbol, CHART.symbol), eq(klines.openTime, new Date(FORMING_OPEN_TIME - CANDLE_MS)));
    await storedCandleChecksDone();
    await getTestDatabase().update(klines).set({ close: '90', volume: '1' }).where(partial);
    const later = new TrailingStopKlineHolds();

    await later.reconcile(READ);

    await storedCandleChecksDone();

    const [row] = await getTestDatabase().select().from(klines).where(partial);
    expect(parseFloat(row!.close)).toBe(100);
  });

  it('is not taken again once no trailing stop reads the stream', async () => {
    await releaseWithoutHolding();

    await holds.reconcile([]);

    expect(heldStreams()).toEqual([]);
  });

  it('is left alone while it is still there', async () => {
    await holds.reconcile(READ);

    expect(heldStreams()).toEqual(heldBy(1));
  });
});
