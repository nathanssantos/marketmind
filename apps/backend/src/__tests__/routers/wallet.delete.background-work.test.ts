import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { activeWatchers, tradeExecutions, wallets } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading-scheduler';
import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { binanceUserStreamService } from '../../services/binance-user-stream';
import { recordExitOrder } from '../../services/trading/exit-order-record';
import { fakeBinance } from '../helpers/fake-binance-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import type { TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestTradeExecution } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

vi.mock('../../services/binance-historical', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-historical')>()),
  smartBackfillKlines: async () => ({ totalInDb: 0, downloaded: 0, gaps: 0, alreadyComplete: true }),
  fetchFuturesKlinesFromAPI: async () => [],
  fetchHistoricalKlinesFromAPI: async () => [],
}));

vi.mock('../../services/exchange-stream-factory', () => ({
  getKlineStreamService: async () => ({ subscribe: async () => undefined, unsubscribe: () => undefined }),
}));

const WATCHED_SYMBOL = 'BTCUSDT';
const WATCHED_INTERVAL = '1h';
const LISTEN_KEY_REFRESH_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SHARED_ORDER_ID = '4071999999';

const ONE_WATCHER_RUNNING = { active: true, watchers: 1 };
const NO_WATCHER_RUNNING = { active: false, watchers: 0 };

const walletsWithBackgroundWork: string[] = [];

const signedIn = async () => {
  const { user, session } = await createAuthenticatedUser();
  return { user, caller: createAuthenticatedCaller(user, session) };
};

const createLiveWallet = async (caller: TestCaller, marketType: 'SPOT' | 'FUTURES', apiKey: string): Promise<Wallet> => {
  const created = await caller.wallet.create({
    name: `${marketType} ${apiKey}`,
    apiKey,
    apiSecret: 'secret',
    walletType: 'live',
    marketType,
    exchange: 'BINANCE',
  });
  const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, created.id));
  if (!wallet) throw new Error('Wallet was not stored');
  walletsWithBackgroundWork.push(wallet.id);
  return wallet;
};

const startWatcher = async (wallet: Wallet): Promise<void> => {
  await createTestAutoTradingConfig({ userId: wallet.userId, walletId: wallet.id, isEnabled: true });
  await autoTradingScheduler.startWatcher(wallet.id, wallet.userId, WATCHED_SYMBOL, WATCHED_INTERVAL, undefined, false, 'FUTURES', true);
};

const storedWatchersOf = async (walletId: string) =>
  getTestDatabase().select().from(activeWatchers).where(eq(activeWatchers.walletId, walletId));

const listenKeyRefreshes = (): number =>
  fakeBinance.state.signedRequests.filter((request) => request.endsWith('/userDataStream/keepalive')).length;

const letListenKeyRefreshIntervalElapse = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(LISTEN_KEY_REFRESH_INTERVAL_MS);
  await new Promise((resolve) => setImmediate(resolve));
};

const makeUndeletable = async (wallet: Wallet, otherWallet: Wallet): Promise<void> => {
  await recordExitOrder({
    wallet,
    marketType: 'FUTURES',
    order: { orderId: SHARED_ORDER_ID, symbol: WATCHED_SYMBOL, side: 'SELL', type: 'MARKET', status: 'FILLED' },
  });
  const otherTrade = await createTestTradeExecution({ userId: otherWallet.userId, walletId: otherWallet.id, status: 'closed' });
  await getTestDatabase().update(tradeExecutions).set({ exitOrderId: SHARED_ORDER_ID }).where(eq(tradeExecutions.id, otherTrade.id));
};

describe('wallet.delete stops what runs in the background for the wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeBinance.reset();
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const walletId of walletsWithBackgroundWork.splice(0)) {
      binanceFuturesUserStreamService.unsubscribeWallet(walletId);
      binanceUserStreamService.unsubscribeWallet(walletId);
      await autoTradingScheduler.stopAllWatchersForWallet(walletId);
    }
  });

  it('closes the user data stream of a deleted live futures wallet', async () => {
    const { caller } = await signedIn();
    const wallet = await createLiveWallet(caller, 'FUTURES', 'key-a');
    await binanceFuturesUserStreamService.subscribeWallet(wallet);
    expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(true);
    expect(fakeBinance.state.openUserDataStreams).toEqual(['futures-live:key-a']);

    await caller.wallet.delete({ id: wallet.id });

    expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(false);
    expect(fakeBinance.state.openUserDataStreams).toEqual([]);
  });

  it('closes the user data stream of a deleted live spot wallet and stops refreshing its listen key', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { caller } = await signedIn();
    const wallet = await createLiveWallet(caller, 'SPOT', 'key-a');
    await binanceUserStreamService.subscribeWallet(wallet);
    expect(fakeBinance.state.openUserDataStreams).toEqual(['spot:listen-key-of-key-a']);
    await letListenKeyRefreshIntervalElapse();
    expect(listenKeyRefreshes()).toBe(1);

    await caller.wallet.delete({ id: wallet.id });
    await letListenKeyRefreshIntervalElapse();

    expect(fakeBinance.state.openUserDataStreams).toEqual([]);
    expect(listenKeyRefreshes()).toBe(1);
  });

  it('stops the watchers of a deleted live wallet', async () => {
    const { caller } = await signedIn();
    const wallet = await createLiveWallet(caller, 'FUTURES', 'key-a');
    await startWatcher(wallet);
    expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(ONE_WATCHER_RUNNING);

    await caller.wallet.delete({ id: wallet.id });

    expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(NO_WATCHER_RUNNING);
  });

  it('stops the watchers of a deleted paper wallet', async () => {
    const { caller } = await signedIn();
    const created = await caller.wallet.createPaper({ name: 'Paper' });
    const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, created.id));
    if (!wallet) throw new Error('Wallet was not stored');
    walletsWithBackgroundWork.push(wallet.id);
    await startWatcher(wallet);
    expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(ONE_WATCHER_RUNNING);

    await caller.wallet.delete({ id: wallet.id });

    expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(NO_WATCHER_RUNNING);
  });

  it('leaves the stream and the watchers of another wallet running', async () => {
    const { caller } = await signedIn();
    const deleted = await createLiveWallet(caller, 'FUTURES', 'key-a');
    const sibling = await createLiveWallet(caller, 'FUTURES', 'key-b');
    await binanceFuturesUserStreamService.subscribeWallet(deleted);
    await binanceFuturesUserStreamService.subscribeWallet(sibling);
    await startWatcher(deleted);
    await startWatcher(sibling);

    await caller.wallet.delete({ id: deleted.id });

    expect(binanceFuturesUserStreamService.isWalletSubscribed(sibling.id)).toBe(true);
    expect(fakeBinance.state.openUserDataStreams).toEqual(['futures-live:key-b']);
    expect(autoTradingScheduler.getWatcherStatus(sibling.id)).toEqual(ONE_WATCHER_RUNNING);
    expect(await storedWatchersOf(sibling.id)).toHaveLength(1);
  });

  it('keeps the stream and the watchers of a wallet whose deletion failed', async () => {
    const { caller } = await signedIn();
    const kept = await createLiveWallet(caller, 'FUTURES', 'key-a');
    const sibling = await createLiveWallet(caller, 'FUTURES', 'key-b');
    await makeUndeletable(kept, sibling);
    await binanceFuturesUserStreamService.subscribeWallet(kept);
    await startWatcher(kept);

    await expect(caller.wallet.delete({ id: kept.id })).rejects.toThrow();

    expect(binanceFuturesUserStreamService.isWalletSubscribed(kept.id)).toBe(true);
    expect(fakeBinance.state.openUserDataStreams).toEqual(['futures-live:key-a']);
    expect(autoTradingScheduler.getWatcherStatus(kept.id)).toEqual(ONE_WATCHER_RUNNING);
    expect(await storedWatchersOf(kept.id)).toHaveLength(1);
  });

  it('keeps the stream and the watchers of a live wallet that is refused because it has an open trade', async () => {
    const { caller } = await signedIn();
    const wallet = await createLiveWallet(caller, 'FUTURES', 'key-a');
    await createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, status: 'open' });
    await binanceFuturesUserStreamService.subscribeWallet(wallet);
    await startWatcher(wallet);

    await expect(caller.wallet.delete({ id: wallet.id })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(true);
    expect(fakeBinance.state.openUserDataStreams).toEqual(['futures-live:key-a']);
    expect(autoTradingScheduler.getWatcherStatus(wallet.id)).toEqual(ONE_WATCHER_RUNNING);
    expect(await storedWatchersOf(wallet.id)).toHaveLength(1);
  });
});
