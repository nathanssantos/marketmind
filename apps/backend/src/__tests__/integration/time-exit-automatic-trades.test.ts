import type { PositionSide } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { autoTradingConfig, klines, tradeExecutions } from '../../db/schema';
import { AutoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { OpportunityCostManagerService } from '../../services/auto-trading/opportunity-cost-manager';
import { priceCache } from '../../services/market-data/price-cache';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const INTERVAL = '1m';
const ENTRY_PRICE = 100;
const SECONDS_INTO_THE_ENTRY_CANDLE = 2 * TIME_MS.SECOND;
const ENTRY_CANDLE = Math.floor(Date.UTC(2026, 0, 5) / TIME_MS.MINUTE) * TIME_MS.MINUTE;
const MANY_TRADES = 6;
const BARS_BEFORE_TIGHTENING = 10;

const LONG_STOP_PAST_FEES = 100.10005;
const SHORT_STOP_PAST_FEES = 99.90005;
const PRICE_DECIMALS = 5;

interface CandleCounter {
  incrementBarsForOpenTrades: (symbol: string, interval: string, currentPrice: number) => Promise<void>;
}

const scheduler = new AutoTradingScheduler() as unknown as CandleCounter;

const watcherSeesTheCandleClose = (price = ENTRY_PRICE): Promise<void> => scheduler.incrementBarsForOpenTrades(SYMBOL, INTERVAL, price);

const openTimeOf = (minutesAfterEntryCandle: number): number => ENTRY_CANDLE + minutesAfterEntryCandle * TIME_MS.MINUTE;

const storeCandle = async (minutesAfterEntryCandle: number): Promise<void> => {
  const price = String(ENTRY_PRICE);
  await getTestDatabase().insert(klines).values({
    symbol: SYMBOL,
    interval: INTERVAL,
    marketType: 'FUTURES',
    openTime: new Date(openTimeOf(minutesAfterEntryCandle)),
    closeTime: new Date(openTimeOf(minutesAfterEntryCandle + 1) - 1),
    open: price,
    high: price,
    low: price,
    close: price,
    volume: '1',
  });
};

const candleCloses = async (minutesAfterEntryCandle: number): Promise<void> => {
  await storeCandle(minutesAfterEntryCandle);
  vi.setSystemTime(openTimeOf(minutesAfterEntryCandle + 1));
};

interface TradeOptions {
  side?: PositionSide;
  stopLoss?: number;
  barsInTrade?: number;
  tightensWhenStale?: boolean;
  openedByHand?: boolean;
  status?: 'open' | 'closed';
}

const openTrade = async ({ side = 'LONG', stopLoss = 95, barsInTrade = 0, tightensWhenStale = false, openedByHand = false, status = 'open' }: TradeOptions = {}): Promise<string> => {
  const db = getTestDatabase();
  const { user } = await createAuthenticatedUser();
  const { id: walletId } = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  await createTestAutoTradingConfig({ userId: user.id, walletId });
  await db
    .update(autoTradingConfig)
    .set({
      opportunityCostEnabled: true,
      timeBasedStopTighteningEnabled: !tightensWhenStale,
      timeTightenAfterBars: BARS_BEFORE_TIGHTENING,
      maxHoldingPeriodBars: tightensWhenStale ? BARS_BEFORE_TIGHTENING : BARS_BEFORE_TIGHTENING * 10,
      staleTradeAction: 'TIGHTEN_STOP',
      stalePriceThresholdPercent: '0.5',
    })
    .where(eq(autoTradingConfig.walletId, walletId));

  const { id } = await createTestTradeExecution({
    userId: user.id,
    walletId,
    symbol: SYMBOL,
    side,
    entryPrice: String(ENTRY_PRICE),
    stopLoss: String(stopLoss),
    status,
  });
  await db
    .update(tradeExecutions)
    .set({
      entryInterval: INTERVAL,
      openedAt: new Date(ENTRY_CANDLE + SECONDS_INTO_THE_ENTRY_CANDLE),
      barsInTrade,
      ...(openedByHand ? { setupType: null } : {}),
    })
    .where(eq(tradeExecutions.id, id));
  return id;
};

const tradeOf = async (executionId: string) => {
  const [trade] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!trade) throw new Error(`Execution ${executionId} not found`);
  return trade;
};

const barsOf = async (executionId: string): Promise<number | null> => (await tradeOf(executionId)).barsInTrade;

describe('time exits of a trade opened by a strategy', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: ENTRY_CANDLE });
    await cleanupTables();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('bars in trade', () => {
    it('counts a candle once when two wallets watch the same symbol and interval', async () => {
      const trades = [await openTrade(), await openTrade()];
      await candleCloses(0);

      await Promise.all([watcherSeesTheCandleClose(), watcherSeesTheCandleClose()]);
      await watcherSeesTheCandleClose();
      expect(await Promise.all(trades.map(barsOf))).toEqual([1, 1]);

      await candleCloses(1);
      await watcherSeesTheCandleClose();
      await watcherSeesTheCandleClose();
      expect(await Promise.all(trades.map(barsOf))).toEqual([2, 2]);
    });

    it('skips the candle that closed before the trade opened', async () => {
      await storeCandle(-1);
      const trade = await openTrade();

      await watcherSeesTheCandleClose();

      expect(await barsOf(trade)).toBe(0);
    });

    it('counts a candle stored late together with the next one', async () => {
      const trade = await openTrade();
      vi.setSystemTime(openTimeOf(1));
      await watcherSeesTheCandleClose();
      expect(await barsOf(trade)).toBe(0);

      await storeCandle(0);
      await candleCloses(1);
      await watcherSeesTheCandleClose();

      expect(await barsOf(trade)).toBe(2);
    });

    it('leaves a closed trade alone', async () => {
      const trade = await openTrade({ status: 'closed' });
      await candleCloses(0);

      await watcherSeesTheCandleClose();

      expect(await barsOf(trade)).toBe(0);
    });

    it('stores the price extremes and the bar of the last large move', async () => {
      const trade = await openTrade();
      await candleCloses(0);
      await watcherSeesTheCandleClose(101);
      await candleCloses(1);
      await watcherSeesTheCandleClose(99.8);

      const { highestPriceSinceEntry, lowestPriceSinceEntry, lastPriceMovementBar } = await tradeOf(trade);

      expect([Number(highestPriceSinceEntry), Number(lowestPriceSinceEntry), lastPriceMovementBar]).toEqual([101, 99.8, 2]);
    });

    it('reads the database the same number of times for one trade and for many', async () => {
      const readsOfOneCandle = async (openTrades: number): Promise<number> => {
        await cleanupTables();
        vi.setSystemTime(ENTRY_CANDLE);
        for (let opened = 0; opened < openTrades; opened++) await openTrade();
        await candleCloses(0);
        const query = vi.spyOn(pg.Pool.prototype, 'query');
        await watcherSeesTheCandleClose();
        const reads = query.mock.calls.filter(([statement]) => JSON.stringify(statement).includes('select')).length;
        query.mockRestore();
        return reads;
      };

      const withOneTrade = await readsOfOneCandle(1);

      expect(withOneTrade).toBeGreaterThan(0);
      expect(await readsOfOneCandle(MANY_TRADES)).toBe(withOneTrade);
    });
  });

  describe('time-based tightening', () => {
    const stopAfterOneCheck = async (trade: TradeOptions, price: number): Promise<number> => {
      const executionId = await openTrade({ barsInTrade: BARS_BEFORE_TIGHTENING, ...trade });
      vi.spyOn(priceCache, 'fetchPrice').mockResolvedValue(price);
      await new OpportunityCostManagerService().checkAllPositions();
      return Number((await tradeOf(executionId)).stopLoss);
    };

    it.each([
      { side: 'LONG', stopLoss: 95, price: 100.3, stop: LONG_STOP_PAST_FEES },
      { side: 'SHORT', stopLoss: 105, price: 99.7, stop: SHORT_STOP_PAST_FEES },
    ] as const)('moves the stop of a $side past the entry and its fees', async ({ side, stopLoss, price, stop }) => {
      expect(await stopAfterOneCheck({ side, stopLoss }, price)).toBeCloseTo(stop, PRICE_DECIMALS);
    });

    it.each([
      { side: 'LONG', stopLoss: 95, price: 100.05 },
      { side: 'SHORT', stopLoss: 105, price: 99.95 },
    ] as const)('waits while the profit of a $side does not cover the fees', async ({ side, stopLoss, price }) => {
      expect(await stopAfterOneCheck({ side, stopLoss }, price)).toBe(stopLoss);
    });

    it.each([
      { price: 100.3, stop: LONG_STOP_PAST_FEES, alerted: false },
      { price: 100.05, stop: 95, alerted: true },
    ])('puts the stop of a stale trade at $stop with the price at $price, alerting only: $alerted', async ({ price, stop, alerted }) => {
      const executionId = await openTrade({ barsInTrade: BARS_BEFORE_TIGHTENING, tightensWhenStale: true });
      vi.spyOn(priceCache, 'fetchPrice').mockResolvedValue(price);

      await new OpportunityCostManagerService().checkAllPositions();

      const { stopLoss, opportunityCostAlertSentAt } = await tradeOf(executionId);
      expect(Number(stopLoss)).toBeCloseTo(stop, PRICE_DECIMALS);
      expect(opportunityCostAlertSentAt !== null).toBe(alerted);
    });

    it('keeps the exact entry for a trade opened by hand', async () => {
      expect(await stopAfterOneCheck({ openedByHand: true }, 100.3)).toBe(ENTRY_PRICE);
    });
  });
});
