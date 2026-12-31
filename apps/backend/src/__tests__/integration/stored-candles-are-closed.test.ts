import { INTERVAL_MS } from '@marketmind/types';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { klines } from '../../db/schema';
import { IBKlineStream } from '../../exchange/interactive-brokers/kline-stream';
import { smartBackfillIBKlines } from '../../services/klines/ib-historical';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { fillGap } from '../../services/kline-maintenance/gap-detection';
import { checkAfterReconnection } from '../../services/kline-maintenance/reconnection-validator';
import { prefetchKlines } from '../../services/klines/kline-prefetch';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class StubClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
  }
  return { ...actual, USDMClient: StubClient, MainClient: StubClient };
});

const PAIR = { symbol: 'ETHUSDT', interval: '1h', marketType: 'FUTURES' } as const;
const CANDLE_MS = INTERVAL_MS[PAIR.interval];
const FORMING_OPEN_TIME = Date.UTC(2026, 5, 10, 13);
const MID_CANDLE = FORMING_OPEN_TIME + CANDLE_MS / 2;
const JUST_BEFORE_THE_CLOSE = FORMING_OPEN_TIME + CANDLE_MS - 100;
const JUST_AFTER_THE_CLOSE = FORMING_OPEN_TIME + CANDLE_MS + 100;
const LAST_CLOSED_OPEN_TIME = FORMING_OPEN_TIME - CANDLE_MS;
const STORED_CANDLES = 40;
const MISSING_CANDLES = 5;
const PARTIAL = { close: 1973, volume: 10 };
const FINAL = { close: 2023, volume: 1000 };

let answerArrivesAt: number | null = null;

const exchangeCandlesFrom = (url: string): unknown[][] => {
  const params = new URL(url).searchParams;
  const answeredAt = Date.now();
  const newest = Math.min(answeredAt, Number(params.get('endTime') ?? answeredAt));
  const candles: unknown[][] = [];
  const firstOpenTime = Math.ceil(Number(params.get('startTime')) / CANDLE_MS) * CANDLE_MS;
  for (let openTime = firstOpenTime; openTime <= newest && candles.length < Number(params.get('limit')); openTime += CANDLE_MS) {
    const closeTime = openTime + CANDLE_MS - 1;
    const { close, volume } = closeTime < answeredAt ? FINAL : PARTIAL;
    candles.push([openTime, '2000', '2030', '1960', String(close), String(volume), closeTime, '1', 5, '1', '1', '0']);
  }
  if (answerArrivesAt !== null) vi.setSystemTime(answerArrivesAt);
  return candles;
};

const candleRow = (openTime: number, { close, volume }: typeof FINAL) => ({
  ...PAIR,
  openTime: new Date(openTime),
  closeTime: new Date(openTime + CANDLE_MS - 1),
  open: '2000',
  high: '2030',
  low: '1960',
  close: String(close),
  volume: String(volume),
});

const storeClosedCandlesUntil = (newestOpenTime: number) =>
  getTestDatabase().insert(klines).values(
    Array.from({ length: STORED_CANDLES }, (_, ago) => candleRow(newestOpenTime - ago * CANDLE_MS, FINAL)),
  );

const storedFrom = async (symbol: string) => {
  const rows = await getTestDatabase().select().from(klines).where(and(eq(klines.symbol, symbol), eq(klines.interval, PAIR.interval))).orderBy(asc(klines.openTime));
  return rows.map((row) => ({ openTime: row.openTime.getTime(), close: parseFloat(row.close), volume: parseFloat(row.volume) }));
};

const newestStored = async (symbol: string = PAIR.symbol) => (await storedFrom(symbol)).at(-1);

const fill = () => prefetchKlines({ ...PAIR, targetCount: STORED_CANDLES, silent: true });

const fillGapAtTheEnd = () =>
  fillGap({
    ...PAIR,
    gapStart: new Date(LAST_CLOSED_OPEN_TIME - (MISSING_CANDLES - 1) * CANDLE_MS),
    gapEnd: new Date(LAST_CLOSED_OPEN_TIME),
    missingCandles: MISSING_CANDLES,
  }, true);

describe('candles stored from an exchange answer', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    answerArrivesAt = null;
    vi.useFakeTimers({ toFake: ['Date'], now: MID_CANDLE });
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => new Response(JSON.stringify(exchangeCandlesFrom(String(url))))));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('end at the last closed candle when a backfill fills the end of the series', async () => {
    await storeClosedCandlesUntil(LAST_CLOSED_OPEN_TIME - MISSING_CANDLES * CANDLE_MS);

    await fill();

    expect(await newestStored()).toEqual({ openTime: LAST_CLOSED_OPEN_TIME, ...FINAL });
    expect(await storedFrom(PAIR.symbol)).toHaveLength(STORED_CANDLES + MISSING_CANDLES);
  });

  it('end at the last closed candle when kline maintenance fills a gap', async () => {
    await storeClosedCandlesUntil(LAST_CLOSED_OPEN_TIME - MISSING_CANDLES * CANDLE_MS);

    await fillGapAtTheEnd();

    expect(await newestStored()).toEqual({ openTime: LAST_CLOSED_OPEN_TIME, ...FINAL });
    expect(await storedFrom(PAIR.symbol)).toHaveLength(STORED_CANDLES + MISSING_CANDLES);
  });

  it('hold the final values of a candle that was forming at the previous backfill', async () => {
    await storeClosedCandlesUntil(LAST_CLOSED_OPEN_TIME - MISSING_CANDLES * CANDLE_MS);
    await fill();

    vi.setSystemTime(FORMING_OPEN_TIME + CANDLE_MS + CANDLE_MS / 2);
    await fill();

    expect(await newestStored()).toEqual({ openTime: FORMING_OPEN_TIME, ...FINAL });
  });

  it.each([
    ['a backfill', fill],
    ['kline maintenance', fillGapAtTheEnd],
  ])('leave out a candle that closed while the answer to %s was on its way', async (_, store) => {
    await storeClosedCandlesUntil(LAST_CLOSED_OPEN_TIME - MISSING_CANDLES * CANDLE_MS);
    vi.setSystemTime(JUST_BEFORE_THE_CLOSE);
    answerArrivesAt = JUST_AFTER_THE_CLOSE;

    await store();

    expect(await newestStored()).toEqual({ openTime: LAST_CLOSED_OPEN_TIME, ...FINAL });
  });

  it('store nothing and do not fail when the only candle answered is still forming', async () => {
    await storeClosedCandlesUntil(LAST_CLOSED_OPEN_TIME - 2 * CANDLE_MS);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([
      [FORMING_OPEN_TIME, '2000', '2030', '1960', '1973', '10', FORMING_OPEN_TIME + CANDLE_MS - 1, '1', 5, '1', '1', '0'],
    ]))));

    const result = await fill();

    expect(result).toMatchObject({ success: true, downloaded: 0 });
    expect(await storedFrom(PAIR.symbol)).toHaveLength(STORED_CANDLES);
  });

  it('end at the last closed candle for an Interactive Brokers symbol', async () => {
    vi.spyOn(IBKlineStream.prototype, 'getHistoricalData').mockResolvedValue(
      [LAST_CLOSED_OPEN_TIME, FORMING_OPEN_TIME].map((openTime) => ({
        openTime, closeTime: openTime + CANDLE_MS - 1, open: '100', high: '101', low: '99', close: '100', volume: '7',
        quoteVolume: '0', trades: 0, takerBuyBaseVolume: '0', takerBuyQuoteVolume: '0',
      })),
    );

    await smartBackfillIBKlines('AAPL', PAIR.interval, STORED_CANDLES);

    expect((await storedFrom('AAPL')).map((candle) => candle.openTime)).toEqual([LAST_CLOSED_OPEN_TIME]);
  });
});

describe('a partial candle stored before', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    answerArrivesAt = null;
    vi.useFakeTimers({ toFake: ['Date'], now: MID_CANDLE });
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => new Response(JSON.stringify(exchangeCandlesFrom(String(url))))));
    await storeClosedCandlesUntil(LAST_CLOSED_OPEN_TIME - CANDLE_MS);
    await getTestDatabase().insert(klines).values(candleRow(LAST_CLOSED_OPEN_TIME, PARTIAL));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is left as it is by a backfill', async () => {
    await fill();

    expect(await newestStored()).toEqual({ openTime: LAST_CLOSED_OPEN_TIME, ...PARTIAL });
  });

  it('is corrected by the check that opening its chart triggers', async () => {
    await getKlineMaintenance().forceCheckSymbol(PAIR.symbol, PAIR.interval, PAIR.marketType);

    expect((await storedFrom(PAIR.symbol)).find((candle) => candle.openTime === LAST_CLOSED_OPEN_TIME)).toEqual({ openTime: LAST_CLOSED_OPEN_TIME, ...FINAL });
  });

  it('is corrected by the check that follows a stream reconnect', async () => {
    await checkAfterReconnection([PAIR]);

    expect(await newestStored()).toEqual({ openTime: LAST_CLOSED_OPEN_TIME, ...FINAL });
  });
});
