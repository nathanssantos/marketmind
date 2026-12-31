import { TIME_MS, type Kline } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, wallets } from '../../db/schema';
import { closeTradesTheirStrategyLeft } from '../../services/auto-trading/processing/strategy-exits';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import type { StrategyPlots } from '../../services/pine/strategy-plots';
import type { PineStrategy } from '../../services/pine/types';
import { WatcherLogBuffer } from '../../services/auto-trading/watcher-batch-logger';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestTradeExecution, createTestUser, createTestWallet } from '../helpers/test-fixtures';

const LAST_OPEN_TIME = Date.UTC(2026, 5, 10);
const STRATEGY = { metadata: { id: 'hull-ma-trend', name: 'Hull MA Trend' }, source: '', filePath: '' } as unknown as PineStrategy;
const NO_PLOTS: StrategyPlots = { signal: 0, stopLoss: null, takeProfit: null, confidence: null, exitSignal: null };

const lastCandle: Kline = {
  openTime: LAST_OPEN_TIME,
  closeTime: LAST_OPEN_TIME + TIME_MS.DAY - 1,
  open: '100',
  high: '112',
  low: '99',
  close: '110',
  volume: '1',
  quoteVolume: '100',
  trades: 1,
  takerBuyBaseVolume: '0',
  takerBuyQuoteVolume: '0',
};

describe('closing the trades their strategy left', () => {
  let watcher: ActiveWatcher;
  const evaluateLastCandle = vi.fn<(strategy: PineStrategy) => Promise<StrategyPlots>>();

  const openTrade = async (overrides: Partial<typeof tradeExecutions.$inferInsert> = {}) => {
    const trade = await createTestTradeExecution({ userId: watcher.userId, walletId: watcher.walletId, symbol: watcher.symbol, side: 'LONG' });
    await getTestDatabase()
      .update(tradeExecutions)
      .set({
        status: 'open',
        marketType: 'FUTURES',
        entryPrice: '100',
        quantity: '1',
        setupType: STRATEGY.metadata.id,
        entryInterval: '1d',
        openedAt: new Date(LAST_OPEN_TIME - 3 * TIME_MS.DAY),
        ...overrides,
      })
      .where(eq(tradeExecutions.id, trade.id));
    return trade.id;
  };
  const stored = async (id: string) => (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)))[0];
  const run = () =>
    closeTradesTheirStrategyLeft({
      watcher,
      lastCandle,
      strategies: [STRATEGY],
      evaluateLastCandle,
      logBuffer: new WatcherLogBuffer('watcher', watcher.symbol, watcher.interval, watcher.marketType),
    });

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    evaluateLastCandle.mockReset().mockResolvedValue({ ...NO_PLOTS, exitSignal: 1 });
    const { user } = await createTestUser();
    const wallet = await createTestWallet({ userId: user.id });
    watcher = {
      walletId: wallet.id,
      userId: user.id,
      symbol: 'BTCUSDT',
      interval: '1d',
      marketType: 'FUTURES',
      exchange: 'BINANCE',
      enabledStrategies: [],
      stopTimer: () => {},
      lastProcessedTime: 0,
      isManual: true,
    };
  });

  it('closes the trade at the close of the candle that gave the exit signal', async () => {
    const id = await openTrade();
    await run();
    const trade = await stored(id);
    expect(trade).toMatchObject({ status: 'closed', exitReason: 'EXIT_SIGNAL' });
    expect(Number(trade?.exitPrice)).toBe(110);
  });

  it('counts the part closed before in the result, and only the rest in the balance', async () => {
    const balance = async () => Number((await getTestDatabase().select().from(wallets).where(eq(wallets.id, watcher.walletId)))[0]?.currentBalance);
    const before = await balance();
    const id = await openTrade({ partialClosePnl: '25' });

    await run();

    const credited = (await balance()) - before;
    expect(credited).toBeGreaterThan(9);
    expect(credited).toBeLessThan(10);
    expect(Number((await stored(id))?.pnl)).toBeCloseTo(credited + 25, 6);
  });

  it('keeps the trade while its strategy says nothing', async () => {
    evaluateLastCandle.mockResolvedValue(NO_PLOTS);
    const id = await openTrade();
    await run();
    expect((await stored(id))?.status).toBe('open');
  });

  it('closes a trade that reached its time limit even when the strategy no longer exists', async () => {
    const id = await openTrade({ setupType: 'removed-strategy', openedAt: new Date(LAST_OPEN_TIME - 29 * TIME_MS.DAY) });
    await run();
    expect(await stored(id)).toMatchObject({ status: 'closed', exitReason: 'MAX_BARS' });
  });

  it.each([
    { trade: 'a manual trade', overrides: { setupType: null, entryInterval: null } },
    { trade: 'a trade of another timeframe', overrides: { entryInterval: '4h' } },
    { trade: 'a trade of another symbol', overrides: { symbol: 'ETHUSDT' } },
  ])('never touches $trade', async ({ overrides }) => {
    const id = await openTrade(overrides);
    await run();
    expect((await stored(id))?.status).toBe('open');
    expect(evaluateLastCandle).not.toHaveBeenCalled();
  });
});
