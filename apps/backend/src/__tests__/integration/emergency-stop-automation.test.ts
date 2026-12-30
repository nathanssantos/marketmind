import type { ScalpingSignal, TradingSetup } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, scalpingConfig, tradeExecutions, type Wallet } from '../../db/schema';
import { autoTradingService } from '../../services/auto-trading';
import { autoTradingScheduler } from '../../services/auto-trading-scheduler';
import { executeLiveOrder } from '../../services/auto-trading/execution/live-order-executor';
import { OrderExecutor } from '../../services/auto-trading/execution/order-executor';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { getDynamicSymbolRotationService } from '../../services/dynamic-symbol-rotation';
import { encryptApiKey } from '../../services/encryption';
import { positionMonitorService } from '../../services/position-monitor';
import { KlineIndicatorManager } from '../../services/scalping/kline-indicator-manager';
import { getScalpingScheduler } from '../../services/scalping/scalping-scheduler';
import { SignalEngine } from '../../services/scalping/signal-engine';
import { claimAutomaticEntry, forgetAutomaticEntries, isAutomaticEntryInProgress } from '../../services/trading/automatic-entry-claims';
import { waitForAutomaticEntries } from '../../services/trading/emergency-stop-entries';
import { WatcherLogBuffer } from '../../services/watcher-batch-logger';
import { generateEntityId } from '../../utils/id';
import { createFakeFuturesBook } from '../helpers/fake-futures-book';
import { lockTable, waitForQuietDatabase } from '../helpers/table-lock';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const OTHER_SYMBOL = 'ETHUSDT';
const WAIT_LIMIT_MS = 10_000;

const book = vi.hoisted(() => ({ client: {} as Record<string, unknown> }));

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => book.client),
  createBinanceFuturesClientFromCredentials: vi.fn(() => book.client),
}));

vi.mock('../../services/binance-exchange-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-exchange-info')>()),
  getAvailableSymbols: async () => [SYMBOL],
}));

vi.mock('../../services/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([SYMBOL, OTHER_SYMBOL].map((symbol) => [symbol, { stepSize: 0.001, tickSize: 0.1, minNotional: 5, minQty: 0.001 }])),
    validateQuantityAgainstMinQty: async () => ({ isValid: true, minQty: 0.001, minValue: 5 }),
  }),
}));

const exchange = createFakeFuturesBook();
Object.assign(book.client, exchange.client);

const LONG_SIGNAL = {
  id: 'signal-1', symbol: SYMBOL, strategy: 'imbalance', direction: 'LONG', entryPrice: 50_000, stopLoss: 49_500, takeProfit: 51_000, confidence: 80, timestamp: 1_780_000_000_000,
} as ScalpingSignal;

const LONG_SETUP = { type: 'breakout-retest', direction: 'LONG', entryPrice: 50_000, confidence: 80, riskRewardRatio: 2 } as TradingSetup;

const signalHandlers: Array<(signal: ScalpingSignal) => void> = [];

const emitSignal = (): void => {
  for (const handler of signalHandlers) handler(LONG_SIGNAL);
};

const setUp = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', initialBalance: '100000', apiKey: encryptApiKey('live-key'), apiSecret: encryptApiKey('live-secret') });
  await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id, isEnabled: true });
  await getTestDatabase().insert(scalpingConfig).values({
    id: generateEntityId(), userId: user.id, walletId: wallet.id, symbols: JSON.stringify([SYMBOL]), isEnabled: true, executionMode: 'MARKET', positionSizePercent: '1',
  });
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

const ENTRY_SOURCES: Record<string, (wallet: Wallet, watcherLog: WatcherLogBuffer) => void> = {
  'a watcher': (wallet, watcherLog) => void enterFromWatcher(wallet, watcherLog),
  scalping: () => emitSignal(),
};

const isScalpingEnabled = async (walletId: string): Promise<boolean | undefined> => {
  const [config] = await getTestDatabase().select().from(scalpingConfig).where(eq(scalpingConfig.walletId, walletId));
  return config?.isEnabled;
};

const expectNothingLeftOnTheExchange = (): void => {
  expect(exchange.amountOn(SYMBOL)).toBe(0);
  expect(exchange.openOrderIds()).toEqual([]);
};

describe('auto-trading during an emergency stop', () => {
  const startedWallets: string[] = [];

  const setUpWithScalping = async () => {
    const created = await setUp();
    startedWallets.push(created.wallet.id);
    await getScalpingScheduler().startScalping(created.wallet.id);
    return created;
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await getTestDatabase().delete(scalpingConfig);
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await getTestDatabase().delete(scalpingConfig);
    await cleanupTables();
    exchange.reset();
    forgetAutomaticEntries();
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(50_000);
    vi.spyOn(KlineIndicatorManager.prototype, 'initialize').mockResolvedValue(undefined);
    vi.spyOn(SignalEngine.prototype, 'onSignal').mockImplementation((handler) => {
      signalHandlers.push(handler);
      return () => undefined;
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    signalHandlers.length = 0;
    for (const walletId of startedWallets.splice(0)) await getScalpingScheduler().stopScalping(walletId);
  });

  it('ends the scalping session, and a later signal starts nothing', async () => {
    const { wallet, stopEverything } = await setUpWithScalping();

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    expect(getScalpingScheduler().isRunning(wallet.id)).toBe(false);
    expect(await isScalpingEnabled(wallet.id)).toBe(false);
    const prepareEntry = vi.spyOn(autoTradingService, 'setFuturesMarginType');
    emitSignal();
    await new Promise((resolve) => setImmediate(resolve));
    expect(prepareEntry).not.toHaveBeenCalled();
    expect(exchange.entryRequests()).toBe(0);
  });

  it('switches scalping off in the database also when no session is running', async () => {
    const { wallet, stopEverything } = await setUp();

    await stopEverything();

    expect(await isScalpingEnabled(wallet.id)).toBe(false);
  });

  it('sends no entry for a signal that was being prepared', async () => {
    const { wallet, stopEverything } = await setUpWithScalping();
    let goOn: () => void = () => undefined;
    const prepare = vi.spyOn(autoTradingService, 'setFuturesMarginType').mockImplementation(() => new Promise((resolve) => { goOn = resolve; }));
    emitSignal();
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled());

    const stop = stopEverything();
    await vi.waitFor(() => expect(getScalpingScheduler().isRunning(wallet.id)).toBe(false));
    goOn();

    await expect(stop).resolves.toMatchObject({ success: true, errors: [] });
    expect(exchange.entryRequests()).toBe(0);
    expectNothingLeftOnTheExchange();
  });

  it.each(Object.keys(ENTRY_SOURCES))('closes an entry of %s that was being sent and fills after the other closes', async (source) => {
    const { wallet, stopEverything } = source === 'scalping' ? await setUpWithScalping() : await setUp();
    let claimedBeforeTheSwitchCheck = false;
    vi.spyOn(autoTradingService, 'setFuturesMarginType').mockImplementation(async () => {
      claimedBeforeTheSwitchCheck = isAutomaticEntryInProgress({ walletId: wallet.id, symbol: SYMBOL });
    });
    const releaseEntry = exchange.holdEntries();
    const watcherLog = new WatcherLogBuffer('watcher', SYMBOL, '1h', 'FUTURES');
    ENTRY_SOURCES[source]!(wallet, watcherLog);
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
