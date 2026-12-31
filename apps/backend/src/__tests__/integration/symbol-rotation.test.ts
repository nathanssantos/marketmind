import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeWatchers, autoTradingConfig, tradeExecutions, tradingProfiles, type Wallet } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { loadRotationSettings } from '../../services/auto-trading/rotation/rotation-settings';
import { tradeExecutionQueries } from '../../services/database/tradeExecutionQueries';
import { getDynamicSymbolRotationService, type RotationResult } from '../../services/auto-trading/dynamic-symbol-rotation';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestTradeExecution, createTestTradingProfile, createTestWallet } from '../helpers/test-fixtures';

const INTERVAL = '1h';
const FIRST_SYMBOL = 'BTCUSDT';
const SECOND_SYMBOL = 'ETHUSDT';

vi.mock('../../services/exchange-stream-factory', () => ({
  getKlineStreamService: async () => ({ subscribe: async () => undefined, unsubscribe: () => undefined }),
}));

vi.mock('../../services/klines/kline-prefetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/klines/kline-prefetch')>()),
  prefetchKlines: async () => ({ success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true }),
  prefetchKlinesAsync: () => undefined,
}));

const rotationOf = (changes: Partial<RotationResult>): RotationResult => ({
  added: [], removed: [], kept: [], keptForTheirTrade: [], targetLimit: 2, skippedInsufficientKlines: [], skippedInsufficientCapital: [], skippedTrend: [], timestamp: new Date(), ...changes,
});

const setUp = async (config: Partial<typeof autoTradingConfig.$inferInsert> = {}) => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, marketType: 'FUTURES' });
  const profile = await createTestTradingProfile({ userId: user.id });
  await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id, isEnabled: true });
  await getTestDatabase().update(autoTradingConfig).set({ useDynamicSymbolSelection: true, ...config }).where(eq(autoTradingConfig.walletId, wallet.id));
  return { wallet, profile, caller: createAuthenticatedCaller(user, session) };
};

const startRotation = (wallet: Wallet, profileId: string) =>
  autoTradingScheduler.startDynamicRotation(wallet.id, wallet.userId, {
    useDynamicSymbolSelection: true, enableAutoRotation: true, dynamicSymbolRotationInterval: '1h', targetWatcherCount: 2, dynamicSymbolExcluded: null, marketType: 'FUTURES', interval: INTERVAL, profileId,
  });

const watchersOf = async (wallet: Wallet) => {
  const watchers = await getTestDatabase().select().from(activeWatchers).where(eq(activeWatchers.walletId, wallet.id)).orderBy(activeWatchers.symbol);
  return watchers.map(({ symbol, profileId }) => ({ symbol, profileId }));
};

describe('symbol rotation', () => {
  const startedWallets: string[] = [];
  const executeRotation = () => vi.spyOn(getDynamicSymbolRotationService(), 'executeRotation');

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.spyOn(getKlineMaintenance(), 'forceCheckSymbol').mockResolvedValue({ gapsFilled: 0, corruptedFixed: 0 });
  });

  afterEach(async () => {
    for (const walletId of startedWallets.splice(0)) await autoTradingScheduler.stopAllWatchersForWallet(walletId);
    vi.restoreAllMocks();
  });

  it('gives the profile of the rotation to the coins added by "rotate now"', async () => {
    const { wallet, profile, caller } = await setUp();
    startedWallets.push(wallet.id);
    executeRotation().mockResolvedValueOnce(rotationOf({ added: [FIRST_SYMBOL] })).mockResolvedValueOnce(rotationOf({ added: [SECOND_SYMBOL] }));
    await startRotation(wallet, profile.id);

    await caller.autoTrading.triggerSymbolRotation({ walletId: wallet.id });

    expect(await watchersOf(wallet)).toEqual([
      { symbol: FIRST_SYMBOL, profileId: profile.id },
      { symbol: SECOND_SYMBOL, profileId: profile.id },
    ]);
  });

  it('reads the stored settings of the wallet with the profile on top', async () => {
    const { wallet, profile } = await setUp({
      dynamicSymbolRotationInterval: '1d', dynamicSymbolExcluded: '["DOGEUSDT"]', enableAutoRotation: false, directionMode: 'long_only', useBtcCorrelationFilter: true, positionSizePercent: '25',
    });
    await getTestDatabase().update(tradingProfiles).set({ directionMode: 'short_only' }).where(eq(tradingProfiles.id, profile.id));
    const target = { interval: INTERVAL, marketType: 'FUTURES' as const, targetWatcherCount: 2, profileId: profile.id };

    await expect(loadRotationSettings({ walletId: wallet.id, ...target })).resolves.toEqual({
      ...target,
      useDynamicSymbolSelection: true,
      enableAutoRotation: false,
      dynamicSymbolRotationInterval: '1d',
      dynamicSymbolExcluded: '["DOGEUSDT"]',
      orderBudget: { walletBalance: parseFloat(wallet.currentBalance ?? '0'), positionSizePercent: 25 },
      useBtcCorrelationFilter: true,
      directionMode: 'short_only',
    });
  });

  it('counts as an automatic trade one that a strategy opened on this market and that did not close', async () => {
    const { wallet } = await setUp();
    const trade = { userId: wallet.userId, walletId: wallet.id };
    await createTestTradeExecution({ ...trade, symbol: 'OPENUSDT', status: 'open' });
    await createTestTradeExecution({ ...trade, symbol: 'PENDINGUSDT', status: 'pending' });
    await createTestTradeExecution({ ...trade, symbol: 'CLOSEDUSDT', status: 'closed' });
    await createTestTradeExecution({ ...trade, symbol: 'SPOTUSDT', status: 'open', marketType: 'SPOT' });
    const manual = await createTestTradeExecution({ ...trade, symbol: 'MANUALUSDT', status: 'open' });
    await getTestDatabase().update(tradeExecutions).set({ setupType: null }).where(eq(tradeExecutions.id, manual.id));

    const symbols = await tradeExecutionQueries.listSymbolsInAutomaticTrades(wallet.id, 'FUTURES');

    expect(symbols.sort()).toEqual(['OPENUSDT', 'PENDINGUSDT']);
  });
});
