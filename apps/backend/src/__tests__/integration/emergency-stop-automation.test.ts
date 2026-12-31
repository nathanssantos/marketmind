import type { TradingSetup } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, tradeExecutions, wallets, type Wallet } from '../../db/schema';
import { autoTradingService } from '../../services/auto-trading/auto-trading';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { executeLiveOrder } from '../../services/auto-trading/execution/live-order-executor';
import { OrderExecutor } from '../../services/auto-trading/execution/order-executor';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { getDynamicSymbolRotationService } from '../../services/auto-trading/dynamic-symbol-rotation';
import { encryptApiKey } from '../../services/account/encryption';
import { positionMonitorService } from '../../services/position-monitor';
import { claimAutomaticEntry, forgetAutomaticEntries, isAutomaticEntryInProgress } from '../../services/trading/automatic-entry-claims';
import { waitForAutomaticEntries } from '../../services/trading/emergency-stop-entries';
import { WatcherLogBuffer } from '../../services/auto-trading/watcher-batch-logger';
import { createFakeFuturesBook } from '../helpers/fake-futures-book';
import { lockTable, waitForQuietDatabase } from '../helpers/table-lock';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const OTHER_SYMBOL = 'ETHUSDT';
const WAIT_LIMIT_MS = 10_000;
const FUTURES_TAKER_FEE_RATE = 0.0005;

const book = vi.hoisted(() => ({ client: {} as Record<string, unknown> }));

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => book.client),
  createBinanceFuturesClientFromCredentials: vi.fn(() => book.client),
}));

vi.mock('../../services/binance/binance-exchange-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-exchange-info')>()),
  getAvailableSymbols: async () => [SYMBOL],
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([SYMBOL, OTHER_SYMBOL].map((symbol) => [symbol, { stepSize: 0.001, tickSize: 0.1, minNotional: 5, minQty: 0.001 }])),
    validateQuantityAgainstMinQty: async () => ({ isValid: true, minQty: 0.001, minValue: 5 }),
  }),
}));

const exchange = createFakeFuturesBook();
Object.assign(book.client, exchange.client);

const LONG_SETUP = { type: 'breakout-retest', direction: 'LONG', entryPrice: 50_000, confidence: 80, riskRewardRatio: 2 } as TradingSetup;

const setUp = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', initialBalance: '100000', apiKey: encryptApiKey('live-key'), apiSecret: encryptApiKey('live-secret') });
  await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id, isEnabled: true });
  const caller = createAuthenticatedCaller(user, session);
  return { wallet, stopEverything: () => caller.autoTrading.emergencyStop({ walletId: wallet.id }) };
};

const enterFromWatcher = async (wallet: Wallet, watcherLog: WatcherLogBuffer): Promise<void> => {
  const [config] = await getTestDatabase().update(autoTradingConfig).set({
    enabledSetupTypes: '[]', maxPositionSize: '100', positionSizePercent: '10', leverage: null, tpCalculationMode: 'default',
    useTrendFilter: false, useAdxFilter: false, useChoppinessFilter: false, useVwapFilter: false, useStochasticFilter: false,
    useStochasticRecoveryFilter: false, useMomentumTimingFilter: false, useDirectionFilter: false, useBtcCorrelationFilter: false,
    useMarketRegimeFilter: false, useMtfFilter: false, useObvCheckShort: false,
  }).where(eq(autoTradingConfig.walletId, wallet.id)).returning();
  const executor = new OrderExecutor({
    getBtcKlines: async () => [], getHtfKlines: async () => [], getCachedFundingRate: async () => null,
    getCachedConfig: async () => config, getWatcherStatus: () => ({ active: true, watchers: 0 }),
  } as unknown as ConstructorParameters<typeof OrderExecutor>[0]);
  const watcher = {
    walletId: wallet.id, userId: wallet.userId, symbol: SYMBOL, interval: '1h', marketType: 'FUTURES', exchange: 'BINANCE',
    enabledStrategies: [], isManual: false, lastProcessedTime: 0,
  } as unknown as ActiveWatcher;
  const setup = { ...LONG_SETUP, stopLoss: 49_000, takeProfit: 55_000, riskRewardRatio: 5 } as TradingSetup;
  await executor.executeSetupSafe(watcher, setup, [], [], watcherLog);
};

const expectNothingLeftOnTheExchange = (): void => {
  expect(exchange.amountOn(SYMBOL)).toBe(0);
  expect(exchange.openOrderIds()).toEqual([]);
};

describe('auto-trading during an emergency stop', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    forgetAutomaticEntries();
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(50_000);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    { price: 51_000, exitPrice: 51_000, creditedByTheClose: 0.1 * 1_000 - (50_000 + 51_000) * 0.1 * FUTURES_TAKER_FEE_RATE },
    { price: null, exitPrice: null, creditedByTheClose: 0 },
  ])('closes a paper trade closed in part before, with the current price at $price', async ({ price, exitPrice, creditedByTheClose }) => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
    await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id, isEnabled: true });
    const { id } = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, entryPrice: '50000', quantity: '0.1' });
    await getTestDatabase().update(tradeExecutions).set({ partialClosePnl: '30' }).where(eq(tradeExecutions.id, id));
    if (price === null) vi.mocked(positionMonitorService.getCurrentPrice).mockRejectedValue(new Error('no price'));
    else vi.mocked(positionMonitorService.getCurrentPrice).mockResolvedValue(price);

    await createAuthenticatedCaller(user, session).autoTrading.emergencyStop({ walletId: wallet.id });

    const [closed] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
    const [after] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, wallet.id));
    expect(closed).toMatchObject({ status: 'closed', exitReason: 'EMERGENCY_STOP' });
    expect(closed!.exitPrice === null ? null : parseFloat(closed!.exitPrice)).toBe(exitPrice);
    expect(parseFloat(closed!.pnl!)).toBeCloseTo(30 + creditedByTheClose, 6);
    expect(parseFloat(after!.currentBalance!)).toBeCloseTo(10_000 + creditedByTheClose, 6);
  });

  it('sends no entry for a signal that was being prepared', async () => {
    const { wallet, stopEverything } = await setUp();
    let goOn: () => void = () => undefined;
    const prepare = vi.spyOn(autoTradingService, 'setFuturesMarginType').mockImplementation(() => new Promise((resolve) => { goOn = resolve; }));
    const entering = enterFromWatcher(wallet, new WatcherLogBuffer('watcher', SYMBOL, '1h', 'FUTURES'));
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled());

    const stop = stopEverything();
    await vi.waitFor(async () => {
      const [config] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, wallet.id));
      expect(config?.isEnabled).toBe(false);
    });
    goOn();
    await entering;

    await expect(stop).resolves.toMatchObject({ success: true, errors: [] });
    expect(exchange.entryRequests()).toBe(0);
    expectNothingLeftOnTheExchange();
  });

  it('closes an entry of a watcher that was being sent and fills after the other closes', async () => {
    const { wallet, stopEverything } = await setUp();
    let claimedBeforeTheSwitchCheck = false;
    vi.spyOn(autoTradingService, 'setFuturesMarginType').mockImplementation(async () => {
      claimedBeforeTheSwitchCheck = isAutomaticEntryInProgress({ walletId: wallet.id, symbol: SYMBOL });
    });
    const releaseEntry = exchange.holdEntries();
    const watcherLog = new WatcherLogBuffer('watcher', SYMBOL, '1h', 'FUTURES');
    void enterFromWatcher(wallet, watcherLog);
    await vi.waitFor(() => expect(exchange.entryRequests(), JSON.stringify(watcherLog)).toBe(1));
    expect(claimedBeforeTheSwitchCheck).toBe(true);
    exchange.hold(OTHER_SYMBOL, '0.02');

    const stop = stopEverything();
    await vi.waitFor(() => expect(exchange.amountOn(OTHER_SYMBOL)).toBe(0));
    expect(exchange.closeRequests().map(({ symbol }) => symbol)).toEqual([OTHER_SYMBOL]);
    releaseEntry();

    await expect(stop).resolves.toMatchObject({ success: true, positionsClosed: 2, errors: [] });
    expect(exchange.closeRequests().map(({ symbol }) => symbol)).toEqual([OTHER_SYMBOL, SYMBOL]);
    expectNothingLeftOnTheExchange();
    const trades = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    expect(trades.map(({ symbol, status, exitReason }) => ({ symbol, status, exitReason }))).toEqual([{ symbol: SYMBOL, status: 'closed', exitReason: 'EMERGENCY_STOP' }]);
  });

  it('waits ten seconds in total and names each entry still in progress', async () => {
    vi.useFakeTimers();
    const [first] = [SYMBOL, OTHER_SYMBOL].map((symbol) => claimAutomaticEntry({ walletId: 'wallet', symbol }));
    claimAutomaticEntry({ walletId: 'other-wallet', symbol: SYMBOL });
    let problems: unknown;
    void waitForAutomaticEntries('wallet').then((found) => { problems = found; });

    await vi.advanceTimersByTimeAsync(WAIT_LIMIT_MS - 1);
    first?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(problems).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    expect(problems).toEqual([{ code: 'entryStillInProgress', params: { symbol: OTHER_SYMBOL } }]);
  });

  it('answers that it did not finish when an entry is still in progress at the end', async () => {
    const { wallet, stopEverything } = await setUp();
    exchange.hold(OTHER_SYMBOL, '0.02');
    claimAutomaticEntry({ walletId: wallet.id, symbol: SYMBOL });

    await expect(stopEverything()).resolves.toMatchObject({
      success: false,
      positionsClosed: 1,
      errors: [`${SYMBOL}: an automatic entry was still in progress when the stop ended, so it may still open a position. Check this symbol on the exchange.`],
      problems: [{ code: 'entryStillInProgress', params: { symbol: SYMBOL } }],
    });
  });

  it('stops the watchers and the rotation in memory while the database holds the writes', async () => {
    const { wallet, stopEverything } = await setUp();
    vi.spyOn(getDynamicSymbolRotationService(), 'executeRotation').mockResolvedValue({ added: [], removed: [], kept: [], keptForTheirTrade: [], targetLimit: 1 } as unknown as Awaited<ReturnType<ReturnType<typeof getDynamicSymbolRotationService>['executeRotation']>>);
    await autoTradingScheduler.startDynamicRotation(wallet.id, wallet.userId, {
      useDynamicSymbolSelection: true, enableAutoRotation: true, dynamicSymbolRotationInterval: '1h', targetWatcherCount: 1, dynamicSymbolExcluded: null, marketType: 'FUTURES', interval: '1h',
    });
    expect(autoTradingScheduler.isRotationActive(wallet.id)).toBe(true);
    exchange.hold(OTHER_SYMBOL, '0.02');
    const releases = [await lockTable('active_watchers'), await lockTable('auto_trading_config')];

    try {
      await expect(stopEverything()).resolves.toMatchObject({
        success: false,
        positionsClosed: 1,
        errors: ['Auto-trading could not be fully turned off, so it may open new positions: The database did not answer within 2 s'],
      });
      expect(autoTradingScheduler.isRotationActive(wallet.id)).toBe(false);
      expect(exchange.amountOn(OTHER_SYMBOL)).toBe(0);
    } finally {
      for (const release of releases) await release();
    }
    await waitForQuietDatabase();
    const [config] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, wallet.id));
    expect(config?.isEnabled).toBe(false);
  });

  it('sends no entry for a watcher that read the configuration before the stop', async () => {
    const { wallet, stopEverything } = await setUp();
    const [configReadBefore] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, wallet.id));
    const watcher = { walletId: wallet.id, userId: wallet.userId, symbol: SYMBOL, interval: '1h', marketType: 'FUTURES' } as ActiveWatcher;
    await stopEverything();

    const entry = await executeLiveOrder({ watcher, setup: LONG_SETUP, effectiveTakeProfit: undefined, wallet, config: configReadBefore!, dynamicSize: { quantity: 0.01, sizePercent: 1 }, executionId: 'exec-1', setupId: 'setup-1', orderType: 'MARKET', useLimit: false, logBuffer: new WatcherLogBuffer('watcher', SYMBOL, '1h', 'FUTURES') });

    expect(entry).toBeNull();
    expect(exchange.entryRequests()).toBe(0);
  });
});
