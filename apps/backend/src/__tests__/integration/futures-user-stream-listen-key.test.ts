import { USDMClient, WebsocketClient } from 'binance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: vi.fn(() => ({
    getCurrentPositionMode: vi.fn().mockResolvedValue({ dualSidePosition: false }),
  })),
}));

vi.mock('../../services/account/encryption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/account/encryption')>()),
  decryptApiKey: vi.fn((encrypted: string) => encrypted),
}));

import { binanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';

const WALLET_SUBSCRIPTION_SWEEP_MS = 60_000;
const LISTEN_KEY = 'listen-key-1';

type ListenKeyResponse = Awaited<ReturnType<USDMClient['getFuturesUserDataListenKey']>>;
type ConnectResult = Awaited<ReturnType<WebsocketClient['connect']>>;

const createLiveFuturesWallet = async () => {
  const { user } = await createAuthenticatedUser();
  return createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
};

const readUserStreamWallets = () => binanceFuturesUserStreamService.getHealthSnapshot();

describe('futures user stream when Binance refuses the listen key', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.spyOn(WebsocketClient.prototype, 'connect').mockImplementation(
      async (wsKey) => ({ wsKey, ws: {} }) as ConnectResult,
    );
  });

  afterEach(() => {
    binanceFuturesUserStreamService.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not keep the wallet as connected and leaves it out of health.streams', async () => {
    const wallet = await createLiveFuturesWallet();
    const listenKeyRequest = vi
      .spyOn(USDMClient.prototype, 'getFuturesUserDataListenKey')
      .mockRejectedValue(new Error('listen key unavailable'));

    await binanceFuturesUserStreamService.subscribeWallet(wallet);

    expect(listenKeyRequest).toHaveBeenCalledTimes(1);
    expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(false);
    expect(readUserStreamWallets()).toEqual([]);
  });

  it('retries the wallet on the next subscription sweep and reports it healthy once the listen key is granted', async () => {
    const wallet = await createLiveFuturesWallet();
    const listenKeyRequest = vi
      .spyOn(USDMClient.prototype, 'getFuturesUserDataListenKey')
      .mockRejectedValueOnce(new Error('listen key unavailable'))
      .mockResolvedValue({ listenKey: LISTEN_KEY } as ListenKeyResponse);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });

    await binanceFuturesUserStreamService.start();

    expect(listenKeyRequest).toHaveBeenCalledTimes(1);
    expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(false);

    vi.advanceTimersByTime(WALLET_SUBSCRIPTION_SWEEP_MS);
    await vi.waitFor(() => {
      expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(true);
    });

    expect(listenKeyRequest).toHaveBeenCalledTimes(2);
    const userStreamWallets = readUserStreamWallets();
    expect(userStreamWallets).toHaveLength(1);
    expect(userStreamWallets[0]).toMatchObject({ walletId: wallet.id, healthStatus: 'healthy' });
  });
});
