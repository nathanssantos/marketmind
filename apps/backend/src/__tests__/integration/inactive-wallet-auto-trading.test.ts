import type { TradingSetup } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeWatchers, tradeExecutions, wallets } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { executeLiveOrder } from '../../services/auto-trading/execution/live-order-executor';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { WatcherLogBuffer } from '../../services/auto-trading/watcher-batch-logger';
import { getDynamicSymbolRotationService } from '../../services/auto-trading/dynamic-symbol-rotation';
import { encryptApiKey } from '../../services/account/encryption';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { positionMonitorService } from '../../services/position-monitor';
import { generateEntityId } from '../../utils/id';
import { fakeBinance } from '../helpers/fake-binance-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import type { TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const INTERVAL = '1h';
const NO_WATCHER_RUNNING = { active: false, watchers: 0 };
const ONE_WATCHER_RUNNING = { active: true, watchers: 1 };

interface FuturesClient {
  submitNewOrder(request: unknown): Promise<Record<string, unknown>>;
}

vi.mock('binance', async () => {
  const sdk = await (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients();
  return {
    ...sdk,
    USDMClient: class extends (sdk['USDMClient'] as new () => FuturesClient) {
      override async submitNewOrder(request: unknown): Promise<Record<string, unknown>> {
        return { ...(await super.submitNewOrder(request)), avgPrice: '50000' };
      }
    },
  };
});

vi.mock('../../services/binance/binance-exchange-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-exchange-info')>()),
  getAvailableSymbols: async () => [SYMBOL],
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { stepSize: 0.001, tickSize: 0.1, minNotional: 5 }]]),
  }),
}));

vi.mock('../../services/exchange-stream-factory', () => ({
  getKlineStreamService: async () => ({ subscribe: async () => undefined, unsubscribe: () => undefined }),
}));

vi.mock('../../services/klines/kline-prefetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/klines/kline-prefetch')>()),
  prefetchKlines: async () => ({ success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true }),
  prefetchKlinesAsync: () => undefined,
  checkKlineAvailability: async () => ({ hasSufficient: true, totalAvailable: 1, required: 1, apiExhausted: false }),
}));

vi.mock('../../services/protection/protection-orders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/protection/protection-orders')>()),
  createStopLossOrder: async () => ({ algoId: 'stop-1' }),
  createTakeProfitOrder: async () => ({ algoId: 'target-1' }),
}));

const LONG_SETUP = { type: 'breakout-retest', direction: 'LONG', entryPrice: 50_000, confidence: 80, riskRewardRatio: 2 } as TradingSetup;

const liveWallet = async (): Promise<{ caller: TestCaller; wallet: Wallet }> => {
  const { user, session } = await createAuthenticatedUser();
  const created = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('key-a'), apiSecret: encryptApiKey('secret-a') });
  await createTestAutoTradingConfig({ userId: user.id, walletId: created.id, isEnabled: true });
  const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, created.id));
  if (!wallet) throw new Error('Wallet was not stored');
  return { caller: createAuthenticatedCaller(user, session), wallet };
};

const setActive = async (wallet: Wallet, isActive: boolean): Promise<void> => {
  await getTestDatabase().update(wallets).set({ isActive }).where(eq(wallets.id, wallet.id));
};

const startWatcher = async (wallet: Wallet, isManual = true): Promise<void> =>
  autoTradingScheduler.startWatcher({
    walletId: wallet.id,
    userId: wallet.userId,
    symbol: SYMBOL,
    interval: INTERVAL,
    marketType: 'FUTURES',
    isManual,
  });

const storedWatchersOf = async (walletId: string) =>
  getTestDatabase().select().from(activeWatchers).where(eq(activeWatchers.walletId, walletId));

const tradesOf = async (walletId: string) =>
  getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));

const watcherOf = (wallet: Wallet): ActiveWatcher =>
  ({ walletId: wallet.id, userId: wallet.userId, symbol: SYMBOL, interval: INTERVAL, marketType: 'FUTURES' }) as ActiveWatcher;

const enterFromWatcher = async (walletAsCached: Wallet) => {
  const [config] = await getTestDatabase().query.autoTradingConfig.findMany();
  if (!config) throw new Error('Config was not stored');
  return executeLiveOrder({ watcher: watcherOf(walletAsCached), setup: LONG_SETUP, effectiveTakeProfit: undefined, wallet: walletAsCached, config, dynamicSize: { quantity: 0.01, sizePercent: 1 }, executionId: 'exec-1', setupId: 'setup-1', logBuffer: new WatcherLogBuffer('watcher', SYMBOL, INTERVAL, 'FUTURES') });
};

describe('auto-trading of an inactive wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  const startedWallets: string[] = [];

  const newLiveWallet = async () => {
    const created = await liveWallet();
    startedWallets.push(created.wallet.id);
    return created;
  };

  beforeEach(async () => {
    await cleanupTables();
    fakeBinance.reset();
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(LONG_SETUP.entryPrice);
    vi.spyOn(getKlineMaintenance(), 'forceCheckSymbol').mockResolvedValue({ gapsFilled: 0, corruptedFixed: 0 });
  });

  afterEach(async () => {
    for (const walletId of startedWallets.splice(0)) {
      await autoTradingScheduler.stopAllWatchersForWallet(walletId);
    }
    vi.restoreAllMocks();
  });

  describe('watchers', () => {
    it('stop when the wallet is set inactive, and leave another wallet alone', async () => {
      const { caller, wallet } = await newLiveWallet();
      const sibling = await createTestWallet({ userId: wallet.userId, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('key-b'), apiSecret: encryptApiKey('secret-b') });
      startedWallets.push(sibling.id);
      await createTestAutoTradingConfig({ userId: wallet.userId, walletId: sibling.id, isEnabled: true });
      await startWatcher(wallet);
      await startWatcher(sibling);
      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(ONE_WATCHER_RUNNING);

      await caller.wallet.update({ id: wallet.id, isActive: false });

      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(NO_WATCHER_RUNNING);
      expect(await storedWatchersOf(wallet.id)).toEqual([]);
      expect(autoTradingScheduler.getWatcherStatus(sibling.id)).toEqual(ONE_WATCHER_RUNNING);
    });

    it('go on when the wallet is only renamed or is set active again while active', async () => {
      const { caller, wallet } = await newLiveWallet();
      await startWatcher(wallet);

      await caller.wallet.update({ id: wallet.id, name: 'Renamed' });
      await caller.wallet.update({ id: wallet.id, isActive: true });

      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(ONE_WATCHER_RUNNING);
    });

    it('wait for the user after the wallet is set active again', async () => {
      const { caller, wallet } = await newLiveWallet();
      await startWatcher(wallet);
      await caller.wallet.update({ id: wallet.id, isActive: false });

      await caller.wallet.update({ id: wallet.id, isActive: true });
      await autoTradingScheduler.restoreWatchersFromDb();

      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(NO_WATCHER_RUNNING);
      await startWatcher(wallet);
      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(ONE_WATCHER_RUNNING);
    });

    it('are not restored at boot for an inactive wallet, nor later when it is set active', async () => {
      const { caller, wallet } = await newLiveWallet();
      await getTestDatabase().insert(activeWatchers).values({
        id: generateEntityId(), userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, interval: INTERVAL, marketType: 'FUTURES', isManual: true, startedAt: new Date(),
      });
      await setActive(wallet, false);

      await autoTradingScheduler.restoreWatchersFromDb();
      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(NO_WATCHER_RUNNING);

      await caller.wallet.update({ id: wallet.id, isActive: true });
      await autoTradingScheduler.restoreWatchersFromDb();
      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(NO_WATCHER_RUNNING);
    });

    it('added by a rotation do not start on an inactive wallet', async () => {
      const { wallet } = await newLiveWallet();
      vi.spyOn(getDynamicSymbolRotationService(), 'executeRotation').mockResolvedValue({
        added: [SYMBOL], removed: [], kept: [], keptForTheirTrade: [], targetLimit: 1,
      } as unknown as Awaited<ReturnType<ReturnType<typeof getDynamicSymbolRotationService>['executeRotation']>>);
      const rotate = () => autoTradingScheduler.triggerManualRotation(wallet.id, wallet.userId, {
        targetWatcherCount: 1, dynamicSymbolExcluded: null, marketType: 'FUTURES', interval: INTERVAL,
      });

      await setActive(wallet, false);
      await rotate();
      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(NO_WATCHER_RUNNING);

      await setActive(wallet, true);
      await rotate();
      expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(ONE_WATCHER_RUNNING);
    });
  });

  describe('requests of the user', () => {
    const REQUESTS: Array<[string, (caller: TestCaller, walletId: string) => Promise<unknown>]> = [
      ['a watcher', (caller, walletId) => caller.autoTrading.startWatcher({ walletId, symbol: SYMBOL, interval: INTERVAL })],
      ['several watchers', (caller, walletId) => caller.autoTrading.startWatchersBulk({ walletId, symbols: [SYMBOL], interval: INTERVAL })],
      ['a rotation', (caller, walletId) => caller.autoTrading.triggerSymbolRotation({ walletId })],
      ['a detected setup', (caller, walletId) => caller.autoTrading.executeSetup({ walletId, setupId: 'setup-1' })],
    ];

    it.each(REQUESTS)('are refused for %s', async (_name, request) => {
      const { caller, wallet } = await newLiveWallet();
      await setActive(wallet, false);

      await expect(request(caller, wallet.id)).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Wallet is inactive' });

      expect(await tradesOf(wallet.id)).toEqual([]);
      expect(fakeBinance.state.futuresOrders).toEqual([]);
    });
  });

  describe('a signal already in progress', () => {
    it('sends the entry of an active wallet', async () => {
      const { wallet } = await newLiveWallet();

      await enterFromWatcher(wallet);

      expect(fakeBinance.state.futuresOrders).toEqual([expect.objectContaining({ symbol: SYMBOL, side: 'BUY', type: 'MARKET' })]);
    });

    it('sends nothing when the wallet became inactive after it was read', async () => {
      const { wallet: walletReadBefore } = await newLiveWallet();
      await setActive(walletReadBefore, false);
      expect(walletReadBefore.isActive).toBe(true);

      const result = await enterFromWatcher(walletReadBefore);

      expect(result).toBeNull();
      expect(fakeBinance.state.futuresOrders).toEqual([]);
    });
  });
});
