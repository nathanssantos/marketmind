import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { autoTradingConfig, klines, priceCache, symbolTrailingStopOverrides } from '../../db/schema';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop-service';
import { generateEntityId } from '../../utils/id';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const INITIAL_STOP = '95';
const TAKE_PROFIT = '120';
const PRICE_SHORT_OF_THE_ACTIVATION = 101;
const KLINE_INTERVAL = '30m';
const KLINE_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const MANY_TRADES = 6;

const openTradeOnItsOwnWallet = async (): Promise<void> => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const db = getTestDatabase();
  await db.insert(autoTradingConfig).values({ id: generateEntityId(), userId: user.id, walletId: wallet.id, enabledSetupTypes: '[]' });
  await db.insert(symbolTrailingStopOverrides).values({ walletId: wallet.id, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: true });
  await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    entryPrice: ENTRY_PRICE,
    stopLoss: INITIAL_STOP,
    takeProfit: TAKE_PROFIT,
  });
};

const seedMarket = async (): Promise<void> => {
  const now = Date.now();
  const price = String(PRICE_SHORT_OF_THE_ACTIVATION);
  await getTestDatabase().insert(klines).values(
    Array.from({ length: SEEDED_KLINES }, (_, index) => {
      const openTime = now - (SEEDED_KLINES - index) * KLINE_INTERVAL_MS;
      return {
        symbol: SYMBOL,
        interval: KLINE_INTERVAL,
        marketType: 'FUTURES' as const,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + KLINE_INTERVAL_MS - 1),
        open: price,
        high: price,
        low: price,
        close: price,
        volume: '1000',
      };
    }),
  );
  await getTestDatabase().insert(priceCache).values({ symbol: `${SYMBOL}_FUTURES`, price, timestamp: new Date(now) });
};

const queriesOfOnePass = async (openTrades: number): Promise<number> => {
  await cleanupTables();
  await seedMarket();
  for (let opened = 0; opened < openTrades; opened++) await openTradeOnItsOwnWallet();
  const query = vi.spyOn(pg.Pool.prototype, 'query');
  await trailingStopService.klineStreamsRead();
  await trailingStopService.updateTrailingStops();
  const queries = query.mock.calls.length;
  query.mockRestore();
  return queries;
};

describe('what a trailing pass reads from the database', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is the same for one waiting trade and for many on the same symbol', async () => {
    const withOneTrade = await queriesOfOnePass(1);
    const withManyTrades = await queriesOfOnePass(MANY_TRADES);

    expect(withOneTrade).toBeGreaterThan(0);
    expect(withManyTrades).toBe(withOneTrade);
  });
});
