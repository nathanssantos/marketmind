import { once } from 'node:events';
import { WebsocketClient } from 'binance';
import type { MainClient, USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/encryption';
import { orderSyncService } from '../../services/order-sync';
import { positionSyncService } from '../../services/position-sync';
import { pendingWorkToRun, startLocalUserStreamEndpoint } from '../helpers/local-user-stream-endpoint';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import type { TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const { mockReadAccount, mockSpotListenKey, mockEmitStreamReconnected } = vi.hoisted(() => ({
  mockReadAccount: vi.fn(),
  mockSpotListenKey: vi.fn(),
  mockEmitStreamReconnected: vi.fn(),
}));

const futuresClient = (): Partial<USDMClient> => ({
  getCurrentPositionMode: vi.fn().mockResolvedValue({ dualSidePosition: false }),
  getAccountInformationV3: mockReadAccount,
});
const spotClient = (): Partial<MainClient> => ({
  getSpotUserDataListenKey: mockSpotListenKey,
  getAccountInformation: mockReadAccount,
});

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: () => futuresClient(),
  createBinanceClient: () => spotClient(),
}));

vi.mock('../../services/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-futures-client')>()),
  createBinanceFuturesClient: () => futuresClient(),
}));

vi.mock('../../services/income-events/syncFromBinance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/income-events/syncFromBinance')>()),
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

vi.mock('../../services/websocket', async (importOriginal) => {
  const ignoreEmission = (): void => {};
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitStreamReconnected') return mockEmitStreamReconnected;
      return typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { binanceUserStreamService } from '../../services/binance-user-stream';

const API_KEY = 'streamwallet';
const SPOT_RESUBSCRIBE_DELAY_MS = 1_000;
const KEY_REFUSED = { code: -2015, message: 'Invalid API-key, IP, or permissions for action.' };

const inactiveLiveWallet = async (marketType: 'SPOT' | 'FUTURES'): Promise<{ wallet: Wallet; caller: TestCaller }> => {
  const { user, session } = await createAuthenticatedUser();
  const created = await createTestWallet({
    userId: user.id, walletType: 'live', marketType, apiKey: encryptApiKey(API_KEY), apiSecret: encryptApiKey('test-api-secret'),
  });
  const [wallet] = await getTestDatabase().update(wallets).set({ isActive: false }).where(eq(wallets.id, created.id)).returning();
  if (!wallet) throw new Error('Wallet was not stored');
  await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: 'BTCUSDT', status: 'open' });
  return { wallet, caller: createAuthenticatedCaller(user, session) };
};

const deleteWithARefusedKey = async (caller: TestCaller, wallet: Wallet): Promise<void> => {
  mockReadAccount.mockRejectedValue(KEY_REFUSED);
  await caller.wallet.delete({ id: wallet.id, leaveExchangePositionsOpen: true });
};

describe('the user streams of an inactive wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    mockReadAccount.mockReset().mockResolvedValue({});
    mockEmitStreamReconnected.mockReset();
    vi.spyOn(positionSyncService, 'syncWallet').mockResolvedValue({
      changes: { orphanedPositions: [], unknownPositions: [], updatedPositions: [], balanceUpdated: false },
    } as unknown as Awaited<ReturnType<typeof positionSyncService.syncWallet>>);
    vi.spyOn(orderSyncService, 'syncWallet').mockResolvedValue({ synced: false, orphanOrders: [], fixedOrders: [] } as unknown as Awaited<ReturnType<typeof orderSyncService.syncWallet>>);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('on futures', () => {
    let endpoint: Awaited<ReturnType<typeof startLocalUserStreamEndpoint>>;

    beforeEach(async () => {
      endpoint = await startLocalUserStreamEndpoint();
    });

    afterEach(async () => {
      binanceFuturesUserStreamService.stop();
      await endpoint.stop();
    });

    it('are subscribed after a restart while a position is open', async () => {
      const { wallet } = await inactiveLiveWallet('FUTURES');

      await binanceFuturesUserStreamService.start();

      expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(true);
      expect(endpoint.liveSockets()).toHaveLength(1);
    });

    it('come back after a listen key expiry', async () => {
      await inactiveLiveWallet('FUTURES');
      await binanceFuturesUserStreamService.start();
      const told = new Promise<void>((resolve) => mockEmitStreamReconnected.mockImplementationOnce(() => resolve()));

      endpoint.send({ e: 'listenKeyExpired', E: 1, listenKey: `${API_KEY}.1` });
      await told;
      await pendingWorkToRun();

      expect(endpoint.liveSockets()).toHaveLength(1);
      expect(endpoint.listenKeyRequests.count).toBe(2);
    });

    it('do not come back once the wallet is deleted with a refused key', async () => {
      const { wallet, caller } = await inactiveLiveWallet('FUTURES');
      await binanceFuturesUserStreamService.start();
      const [socket] = endpoint.liveSockets();
      const closed = once(socket!, 'close');

      await deleteWithARefusedKey(caller, wallet);
      await closed;
      binanceFuturesUserStreamService.stop();
      await binanceFuturesUserStreamService.start();

      expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(false);
      expect(endpoint.liveSockets()).toHaveLength(0);
      expect(endpoint.listenKeyRequests.count).toBe(1);
    });
  });

  describe('on spot', () => {
    let clients: WebsocketClient[];

    beforeEach(() => {
      clients = [];
      mockSpotListenKey.mockReset().mockResolvedValue({ listenKey: 'spot-listen-key' });
      vi.spyOn(WebsocketClient.prototype, 'subscribeSpotUserDataStreamWithListenKey').mockImplementation(async function (this: WebsocketClient) {
        clients.push(this);
        return undefined;
      });
    });

    afterEach(() => {
      binanceUserStreamService.stop();
    });

    const expireTheListenKey = async (): Promise<void> => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      clients.at(-1)!.emit('message', { e: 'listenKeyExpired', E: 1 } as never);
      await vi.advanceTimersByTimeAsync(SPOT_RESUBSCRIBE_DELAY_MS);
      vi.useRealTimers();
    };

    it('are subscribed after a restart while a position is open', async () => {
      await inactiveLiveWallet('SPOT');

      await binanceUserStreamService.start();

      expect(clients).toHaveLength(1);
    });

    it('come back after a listen key expiry', async () => {
      await inactiveLiveWallet('SPOT');
      await binanceUserStreamService.start();

      await expireTheListenKey();

      await vi.waitFor(() => expect(clients).toHaveLength(2));
    });

    it('do not come back once the wallet is deleted with a refused key, even with an expiry already on its way', async () => {
      const { wallet, caller } = await inactiveLiveWallet('SPOT');
      await binanceUserStreamService.start();
      await deleteWithARefusedKey(caller, wallet);
      const walletReads = vi.spyOn(getTestDatabase(), 'select');

      await expireTheListenKey();

      await vi.waitFor(() => expect(walletReads).toHaveBeenCalled());
      await pendingWorkToRun();
      expect(clients).toHaveLength(1);
      expect(mockSpotListenKey).toHaveBeenCalledTimes(1);
    });
  });
});
