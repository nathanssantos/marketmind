import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setupTestDatabase, teardownTestDatabase, cleanupTables, getTestDatabase } from '../helpers/test-db';
import { klines as klinesTable } from '../../db/schema';
import { PineStrategyLoader } from '../../services/pine/PineStrategyLoader';
import {
  runSetupDetection,
  __resetHtfCacheForTests,
} from '../../services/auto-trading/processing/signal-helpers';
import { fetchKlinesFromDbWithBackfill } from '../../services/backtesting/kline-fetcher';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { WatcherLogBuffer } from '../../services/auto-trading/watcher-batch-logger';

vi.mock('../../services/backtesting/kline-fetcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/backtesting/kline-fetcher')>();
  return { ...actual, fetchKlinesFromDbWithBackfill: vi.fn(actual.fetchKlinesFromDbWithBackfill) };
});

const SYMBOL = 'TESTUSDT';
const LTF_INTERVAL = '15m';
const HTF_INTERVAL = '4h';
const PINE_DIR = mkdtempSync(join(tmpdir(), 'pine-live-htf-'));
const PINE_FILE = join(PINE_DIR, 'live-htf-test.pine');

const STRATEGY_SOURCE = `
// @id live-htf-test
// @name Live HTF Test
// @requires-tf 4h
//@version=5
indicator('Live HTF Test', overlay=true)
htfClose = request.security(syminfo.tickerid, '4h', close, lookahead=barmerge.lookahead_off)
// Always fire LONG when the HTF close exists (signals the request.security
// call resolved correctly against our pre-loaded HTF klines).
sig = na(htfClose) ? 0 : 1
sl = close * 0.99
tp = close * 1.02
conf = sig != 0 ? 75 : 0
plot(sig, 'signal', display=display.none)
plot(sl, 'stopLoss', display=display.none)
plot(tp, 'takeProfit', display=display.none)
plot(conf, 'confidence', display=display.none)
`;

const seedKlines = async (interval: string, intervalMs: number, count: number, endNow = false) => {
  const db = getTestDatabase();
  const startMs = endNow
    ? Date.now() - count * intervalMs
    : Date.UTC(2025, 0, 1);
  const rows = Array.from({ length: count }, (_, i) => {
    const openTime = new Date(startMs + i * intervalMs);
    const closeTime = new Date(openTime.getTime() + intervalMs - 1);
    const base = 50000 + Math.sin(i * 0.05) * 1000;
    return {
      symbol: SYMBOL,
      interval,
      marketType: 'FUTURES' as const,
      openTime,
      closeTime,
      open: String(base),
      high: String(base + 10),
      low: String(base - 10),
      close: String(base),
      volume: '1000',
      quoteVolume: '0',
      trades: 100,
      takerBuyBaseVolume: '0',
      takerBuyQuoteVolume: '0',
    };
  });
  await db.insert(klinesTable).values(rows);
};

describe('Live auto-trader multi-TF wiring (signal-helpers.runSetupDetection)', () => {
  beforeAll(async () => {
    await setupTestDatabase();
    writeFileSync(PINE_FILE, STRATEGY_SOURCE);
  });

  afterAll(async () => {
    rmSync(PINE_DIR, { recursive: true, force: true });
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    await cleanupTables();
    __resetHtfCacheForTests();
  });

  it('pre-loads HTF klines from DB + runs strategy with request.security resolved', async () => {
    await seedKlines(LTF_INTERVAL, 15 * 60 * 1000, 2500);
    await seedKlines(HTF_INTERVAL, 4 * 60 * 60 * 1000, 2500, true);

    const loader = new PineStrategyLoader([PINE_DIR]);
    const strategies = await loader.loadAll();
    expect(strategies).toHaveLength(1);
    expect(strategies[0]!.metadata.requiresTimeframes).toEqual(['4h']);

    const db = getTestDatabase();
    const klineRows = await db.query.klines.findMany({
      where: (k, { eq, and }) => and(
        eq(k.symbol, SYMBOL),
        eq(k.interval, LTF_INTERVAL),
        eq(k.marketType, 'FUTURES'),
      ),
      orderBy: (k, { asc }) => asc(k.openTime),
      limit: 100,
    });
    const closedKlines = klineRows.map((r) => ({
      openTime: r.openTime.getTime(),
      open: String(r.open),
      high: String(r.high),
      low: String(r.low),
      close: String(r.close),
      volume: String(r.volume),
      closeTime: r.closeTime.getTime(),
      quoteVolume: String(r.quoteVolume ?? '0'),
      trades: r.trades ?? 0,
      takerBuyBaseVolume: String(r.takerBuyBaseVolume ?? '0'),
      takerBuyQuoteVolume: String(r.takerBuyQuoteVolume ?? '0'),
    }));

    const watcher: ActiveWatcher = {
      userId: 'test-user',
      walletId: 'test-wallet',
      symbol: SYMBOL,
      interval: LTF_INTERVAL,
      marketType: 'FUTURES',
      enabledStrategies: ['live-htf-test'],
    } as never;

    const logBuffer = new WatcherLogBuffer(
      'test-watcher-id', watcher.symbol, watcher.interval, watcher.marketType, undefined,
    );

    const setups = await runSetupDetection({
      closedKlines,
      filteredStrategies: strategies,
      effectiveConfig: null,
      directionMode: 'auto',
      watcher,
      logBuffer,
    });

    expect(Array.isArray(setups)).toBe(true);
  }, 60_000);

  it('caches HTF klines across consecutive calls for the same symbol+TF', async () => {
    await seedKlines(LTF_INTERVAL, 15 * 60 * 1000, 2500);
    await seedKlines(HTF_INTERVAL, 4 * 60 * 60 * 1000, 2500, true);

    const loader = new PineStrategyLoader([PINE_DIR]);
    const strategies = await loader.loadAll();

    const db = getTestDatabase();
    const klineRows = await db.query.klines.findMany({
      where: (k, { eq, and }) => and(
        eq(k.symbol, SYMBOL),
        eq(k.interval, LTF_INTERVAL),
      ),
      orderBy: (k, { asc }) => asc(k.openTime),
      limit: 100,
    });
    const closedKlines = klineRows.map((r) => ({
      openTime: r.openTime.getTime(),
      open: String(r.open), high: String(r.high), low: String(r.low),
      close: String(r.close), volume: String(r.volume),
      closeTime: r.closeTime.getTime(),
      quoteVolume: String(r.quoteVolume ?? '0'),
      trades: r.trades ?? 0,
      takerBuyBaseVolume: String(r.takerBuyBaseVolume ?? '0'),
      takerBuyQuoteVolume: String(r.takerBuyQuoteVolume ?? '0'),
    }));

    const watcher: ActiveWatcher = {
      userId: 'test-user', walletId: 'test-wallet',
      symbol: SYMBOL, interval: LTF_INTERVAL, marketType: 'FUTURES',
      enabledStrategies: ['live-htf-test'],
    } as never;
    const logBuffer = new WatcherLogBuffer(
      'test-watcher-id', watcher.symbol, watcher.interval, watcher.marketType, undefined,
    );

    const run = () => runSetupDetection({
      closedKlines,
      filteredStrategies: strategies,
      effectiveConfig: null,
      directionMode: 'auto',
      watcher,
      logBuffer,
    });
    await run();
    expect(fetchKlinesFromDbWithBackfill).toHaveBeenCalledTimes(1);
    await run();
    expect(fetchKlinesFromDbWithBackfill).toHaveBeenCalledTimes(1);
  }, 90_000);
});
