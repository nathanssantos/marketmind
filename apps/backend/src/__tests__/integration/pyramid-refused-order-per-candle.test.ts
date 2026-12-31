import { cooldownCandles } from '@marketmind/risk';
import type { TradingSetup } from '@marketmind/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABSOLUTE_MINIMUM_KLINES } from '../../constants';
import { autoTradingConfig, klines, tradeExecutions, type Wallet } from '../../db/schema';
import '../../services/auto-trading/auto-trading-scheduler';
import { OrderExecutor } from '../../services/auto-trading/execution/order-executor';
import { SignalProcessor } from '../../services/auto-trading/processing/signal-processor';
import { createWatcherId, type ActiveWatcher, type SignalProcessorDeps } from '../../services/auto-trading/types';
import { positionMonitorService } from '../../services/position-monitor';
import { createFakeAutoTradingExchange } from '../helpers/fake-auto-trading-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'ETHUSDT';
const CANDLE_MS = 60_000;
const NOW = Date.UTC(2026, 5, 10, 13, 30, 30);
const FORMING_OPEN_TIME = Math.floor(NOW / CANDLE_MS) * CANDLE_MS;
const ADD_PRICE = 102;
const ADD_SETUP = { type: 'add', direction: 'LONG', entryPrice: ADD_PRICE, stopLoss: 99, takeProfit: 130, confidence: 80, riskRewardRatio: 3 } as TradingSetup;

const exchange = createFakeAutoTradingExchange();

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Wallet) => exchange.clientFor(wallet),
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.01 }]]),
    validateQuantityAgainstMinQty: async () => ({ isValid: true, minQty: 0.001, minValue: 5 }),
  }),
}));

vi.mock('../../services/auto-trading/processing/signal-helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/processing/signal-helpers')>()),
  runSetupDetection: async () => [ADD_SETUP],
}));

describe('an automatic add the exchange refuses', () => {
  let processor: SignalProcessor;
  let watcherId: string;
  let finishedCycles: number;

  const storeCandle = (openTime: number) => ({
    symbol: SYMBOL, interval: '1m' as const, marketType: 'FUTURES' as const,
    openTime: new Date(openTime), closeTime: new Date(openTime + CANDLE_MS - 1),
    open: '100', high: '103', low: '99', close: '102', volume: '7',
  });

  const evaluate = async (): Promise<void> => {
    const cycle = finishedCycles + 1;
    processor.queueWatcherProcessing(watcherId);
    await vi.waitFor(() => expect(finishedCycles).toBe(cycle), { timeout: 10_000 });
  };

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockImplementation(async () => exchange.marketPrice());
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    finishedCycles = 0;
    const { user } = await createTestUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', initialBalance: '100000', apiKey: 'key', apiSecret: 'secret' });
    const [config] = await getTestDatabase().insert(autoTradingConfig).values({
      id: 'config', userId: user.id, walletId: wallet.id, isEnabled: true, enabledSetupTypes: '[]',
      maxPositionSize: '100', leverage: 1, tpCalculationMode: 'default', pyramidingEnabled: true,
      useTrendFilter: false, useAdxFilter: false, useChoppinessFilter: false, useVwapFilter: false,
      useStochasticFilter: false, useStochasticRecoveryFilter: false, useMomentumTimingFilter: false,
      useDirectionFilter: false, useBtcCorrelationFilter: false, useMarketRegimeFilter: false, useMtfFilter: false,
    }).returning();
    await getTestDatabase().insert(tradeExecutions).values({
      id: 'position', userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', status: 'open', setupType: 'first',
      marketType: 'FUTURES', entryPrice: '100', quantity: '100', openedAt: new Date(NOW),
    });
    await getTestDatabase().insert(klines).values(
      Array.from({ length: ABSOLUTE_MINIMUM_KLINES }, (_, index) => storeCandle(FORMING_OPEN_TIME - (index + 1) * CANDLE_MS)),
    );
    exchange.moveMarketTo(ADD_PRICE);
    exchange.holdPosition(SYMBOL, 100, 100);
    exchange.refuseEntries(Object.assign(new Error('Margin is insufficient.'), { code: -2019 }));

    const watcher = {
      walletId: wallet.id, userId: user.id, symbol: SYMBOL, interval: '1m', marketType: 'FUTURES', exchange: 'BINANCE',
      enabledStrategies: [], isManual: false, lastProcessedTime: 0,
    } as unknown as ActiveWatcher;
    watcherId = createWatcherId({ walletId: wallet.id, symbol: SYMBOL, interval: '1m', marketType: 'FUTURES' });
    const executor = new OrderExecutor({
      getBtcKlines: async () => [], getHtfKlines: async () => [], getCachedFundingRate: async () => null,
      getCachedConfig: async () => config ?? null, getWatcherStatus: () => ({ active: true, watchers: 0 }),
    });
    processor = new SignalProcessor({
      getActiveWatchers: () => new Map([[watcherId, watcher]]),
      executeSetupSafe: executor.executeSetupSafe.bind(executor),
      validateSetupFilters: async () => true,
      isWatcherRecentlyRotated: () => false,
      getRotationPendingWatcher: () => undefined,
      deleteRotationPendingWatcher: () => {},
      incrementBarsForOpenTrades: async () => {},
      checkAllRotationsOnce: async () => [],
      getConfigCacheStats: () => {
        finishedCycles += 1;
        return { size: 0, hits: 0, misses: 0, preloads: 0, hitRate: 0 };
      },
      isWalletPaused: () => false,
      pauseWatchersForWallet: () => {},
      resumeWatchersForWallet: () => {},
    } as SignalProcessorDeps, { strategies: { loadAllCached: () => Promise.resolve([]) } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const closeCandles = async (count: number): Promise<void> => {
    const firstOpenTime = Math.floor(Date.now() / CANDLE_MS) * CANDLE_MS;
    await getTestDatabase().insert(klines).values(Array.from({ length: count }, (_, index) => storeCandle(firstOpenTime + index * CANDLE_MS)));
    vi.setSystemTime(Date.now() + count * CANDLE_MS);
  };

  it('is sent again only after the cooldown, however often the watcher runs', async () => {
    await evaluate();
    await evaluate();
    await evaluate();
    expect(exchange.entryRequests()).toBe(1);

    await closeCandles(1);
    await evaluate();
    expect(exchange.entryRequests()).toBe(1);

    await closeCandles(cooldownCandles({ interval: '1m' }));
    await evaluate();
    await evaluate();

    expect(exchange.entryRequests()).toBe(2);
    expect(exchange.filledEntries()).toEqual([]);
  });
});
