import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { klines, priceCache as storedPrices, tradeExecutions, wallets } from '../../db/schema';
import { prefetchKlines } from '../../services/klines/kline-prefetch';
import { logger } from '../../logging/logger';
import { positionMonitorService } from '../../services/position-monitor';
import { priceCache as livePrices } from '../../services/market-data/price-cache';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop';
import { trailingStopKlineHolds } from '../../services/trailing-stop/trailing-stop-kline-holds';
import { runTrailingStopPass } from '../../services/trailing-stop/trailing-stop-pass';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const { klineStream, forceCheckSymbol } = vi.hoisted(() => ({
  forceCheckSymbol: vi.fn().mockResolvedValue({ gapsFilled: 0, corruptedFixed: 0 }),
  klineStream: { subscribe: vi.fn(), unsubscribe: vi.fn(), hasSubscription: vi.fn(() => true) },
}));

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class StubClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
  }
  return { ...actual, USDMClient: StubClient, MainClient: StubClient };
});

vi.mock('../../services/exchange-stream-factory', () => ({
  getKlineStreamService: vi.fn(async () => klineStream),
}));

vi.mock('../../services/kline-maintenance', () => ({
  getKlineMaintenance: () => ({ forceCheckSymbol }),
}));

vi.mock('../../services/klines/kline-prefetch', () => ({
  prefetchKlines: vi.fn().mockResolvedValue({ success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true }),
}));

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.1';
const ENTRY_PRICE = 50_000;
const INITIAL_STOP = 49_000;
const TAKE_PROFIT = 60_000;
const PRICE_PAST_THE_ACTIVATION_LEVEL = 59_500;
const DEFAULT_TRAILING_INTERVAL = '30m';
const CONFIGURED_TRAILING_INTERVAL = '1h';
const KLINE_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const KLINE_HALF_RANGE = 0.1;
const POSITION_AGE_MS = 10 * TIME_MS.HOUR;
const KLINES_NEEDED_TO_TRAIL = 20;
const PASS_SETTLE_TIMEOUT_MS = 10_000;

type Caller = ReturnType<typeof createAuthenticatedCaller>;

interface TradingAccount {
  caller: Caller;
  walletId: string;
}

interface TrailingLoop {
  TRAILING_STOP_INTERVAL_MS: number;
  startTrailingStopLoop: () => void;
}

const openAccount = async (): Promise<TradingAccount> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const caller = createAuthenticatedCaller(user, session);
  await caller.autoTrading.getConfig({ walletId: wallet.id });
  return { caller, walletId: wallet.id };
};

const openPositionFromTicket = async ({ caller, walletId }: TradingAccount) => {
  livePrices.updateFromWebSocket(SYMBOL, 'FUTURES', ENTRY_PRICE);
  await caller.trading.createOrder({
    walletId,
    symbol: SYMBOL,
    marketType: 'FUTURES',
    side: 'BUY',
    type: 'MARKET',
    quantity: QUANTITY,
    stopLoss: String(INITIAL_STOP),
    takeProfit: String(TAKE_PROFIT),
  });
  const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));
  const [execution] = rows.filter((row) => row.status === 'open');
  if (!execution) throw new Error(`No open execution on wallet ${walletId}`);
  return execution;
};

const turnSymbolTrailing = ({ caller, walletId }: TradingAccount, trailingStopEnabled: boolean) =>
  caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled });

const openTrailingPosition = async () => {
  const account = await openAccount();
  const execution = await openPositionFromTicket(account);
  await turnSymbolTrailing(account, true);
  return { account, execution };
};

const letPriceRunPastTheActivationLevel = async (executionId: string): Promise<void> => {
  const now = Date.now();
  const db = getTestDatabase();
  await db.update(tradeExecutions).set({ openedAt: new Date(now - POSITION_AGE_MS) }).where(eq(tradeExecutions.id, executionId));
  await db.insert(klines).values(
    Array.from({ length: SEEDED_KLINES }, (_, index) => {
      const openTime = now - (SEEDED_KLINES - index) * KLINE_INTERVAL_MS;
      return {
        symbol: SYMBOL,
        interval: DEFAULT_TRAILING_INTERVAL,
        marketType: 'FUTURES' as const,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + KLINE_INTERVAL_MS - 1),
        open: String(PRICE_PAST_THE_ACTIVATION_LEVEL),
        high: String(PRICE_PAST_THE_ACTIVATION_LEVEL + KLINE_HALF_RANGE),
        low: String(PRICE_PAST_THE_ACTIVATION_LEVEL - KLINE_HALF_RANGE),
        close: String(PRICE_PAST_THE_ACTIVATION_LEVEL),
        volume: '1000',
      };
    }),
  );
  await db.insert(storedPrices).values({ symbol: `${SYMBOL}_FUTURES`, price: String(PRICE_PAST_THE_ACTIVATION_LEVEL), timestamp: new Date(now) });
};

const storedStopOf = async (executionId: string): Promise<number | null> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored.stopLoss === null ? null : parseFloat(stored.stopLoss);
};

const runTrailingLoopOnce = (): void => {
  const loop = positionMonitorService as unknown as TrailingLoop;
  const usualInterval = loop.TRAILING_STOP_INTERVAL_MS;
  loop.TRAILING_STOP_INTERVAL_MS = 0;
  loop.startTrailingStopLoop();
  loop.TRAILING_STOP_INTERVAL_MS = usualInterval;
};

const missingKlineWarnings = (): unknown[] =>
  vi
    .mocked(logger.warn)
    .mock.calls.map((call) => call[0] as unknown)
    .filter((fields) => (fields as { neededKlines?: number } | undefined)?.neededKlines !== undefined);

describe('the candles an open trailing position reads', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    await trailingStopKlineHolds.reconcile([]);
    vi.clearAllMocks();
    vi.spyOn(logger, 'warn');
  });

  afterEach(() => {
    positionMonitorService.stop();
    vi.mocked(logger.warn).mockRestore();
  });

  it('are held and asked for by the trailing loop of the position monitor', async () => {
    const { execution } = await openTrailingPosition();
    await letPriceRunPastTheActivationLevel(execution.id);

    runTrailingLoopOnce();
    await vi.waitFor(async () => expect(await storedStopOf(execution.id)).toBeGreaterThan(INITIAL_STOP), {
      timeout: PASS_SETTLE_TIMEOUT_MS,
    });

    expect(klineStream.subscribe.mock.calls).toEqual([[SYMBOL, DEFAULT_TRAILING_INTERVAL]]);
    expect(prefetchKlines).toHaveBeenCalledWith(
      expect.objectContaining({ symbol: SYMBOL, interval: DEFAULT_TRAILING_INTERVAL, marketType: 'FUTURES' }),
    );
  });

  it('are not held for an open position that does not trail', async () => {
    const account = await openAccount();
    await openPositionFromTicket(account);

    await runTrailingStopPass();

    expect(klineStream.subscribe).not.toHaveBeenCalled();
  });

  it('are held on the interval the symbol configured for its trailing stop', async () => {
    const { account } = await openTrailingPosition();
    await account.caller.trading.updateSymbolTrailingConfig({
      walletId: account.walletId,
      symbol: SYMBOL,
      useIndividualConfig: true,
      trailingStopEnabled: true,
      indicatorInterval: CONFIGURED_TRAILING_INTERVAL,
    });

    await runTrailingStopPass();

    expect(klineStream.subscribe.mock.calls).toEqual([[SYMBOL, CONFIGURED_TRAILING_INTERVAL]]);
  });

  it('are read on Binance futures for a position of a Binance futures wallet', async () => {
    await openTrailingPosition();

    expect(await trailingStopService.klineStreamsRead()).toEqual([
      { exchange: 'BINANCE', marketType: 'FUTURES', symbol: SYMBOL, interval: DEFAULT_TRAILING_INTERVAL },
    ]);
  });

  it('are read on spot for a spot position', async () => {
    const { execution } = await openTrailingPosition();
    await getTestDatabase().update(tradeExecutions).set({ marketType: 'SPOT' }).where(eq(tradeExecutions.id, execution.id));

    expect(await trailingStopService.klineStreamsRead()).toEqual([
      { exchange: 'BINANCE', marketType: 'SPOT', symbol: SYMBOL, interval: DEFAULT_TRAILING_INTERVAL },
    ]);
  });

  it('are read on Interactive Brokers when the wallet trades there', async () => {
    const { account } = await openTrailingPosition();
    await getTestDatabase().update(wallets).set({ exchange: 'INTERACTIVE_BROKERS' }).where(eq(wallets.id, account.walletId));

    expect(await trailingStopService.klineStreamsRead()).toEqual([
      { exchange: 'INTERACTIVE_BROKERS', marketType: 'FUTURES', symbol: SYMBOL, interval: DEFAULT_TRAILING_INTERVAL },
    ]);
  });

  it('stay held from one pass to the next', async () => {
    await openTrailingPosition();

    await runTrailingStopPass();
    await runTrailingStopPass();

    expect(klineStream.subscribe).toHaveBeenCalledTimes(1);
    expect(klineStream.unsubscribe).not.toHaveBeenCalled();
  });

  it('are released once the position is closed', async () => {
    const { execution } = await openTrailingPosition();
    await runTrailingStopPass();

    await getTestDatabase().update(tradeExecutions).set({ status: 'closed', closedAt: new Date() }).where(eq(tradeExecutions.id, execution.id));
    await runTrailingStopPass();

    expect(klineStream.unsubscribe.mock.calls).toEqual([[SYMBOL, DEFAULT_TRAILING_INTERVAL]]);
  });

  it('are released once the symbol stops trailing', async () => {
    const { account } = await openTrailingPosition();
    await runTrailingStopPass();

    await turnSymbolTrailing(account, false);
    await runTrailingStopPass();

    expect(klineStream.unsubscribe.mock.calls).toEqual([[SYMBOL, DEFAULT_TRAILING_INTERVAL]]);
  });

  it('are reported once per position when too few are stored, not on every pass', async () => {
    const { execution } = await openTrailingPosition();

    await trailingStopService.updateTrailingStops();
    await trailingStopService.updateTrailingStops();

    expect(missingKlineWarnings()).toEqual([
      expect.objectContaining({
        executionId: execution.id,
        symbol: SYMBOL,
        interval: DEFAULT_TRAILING_INTERVAL,
        storedKlines: 0,
        neededKlines: KLINES_NEEDED_TO_TRAIL,
      }),
    ]);
  });
});
