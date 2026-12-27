import { USDMClient, WebsocketClient } from 'binance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';
import { createAuthenticatedCaller, createUnauthenticatedCaller } from '../helpers/test-caller';

vi.mock('../../services/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-futures-client')>()),
  createBinanceFuturesClient: vi.fn(() => ({
    getCurrentPositionMode: vi.fn().mockResolvedValue({ dualSidePosition: false }),
  })),
}));

vi.mock('../../services/encryption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/encryption')>()),
  decryptApiKey: vi.fn((encrypted: string) => encrypted),
}));

import { createBinanceFuturesClient } from '../../services/binance-futures-client';
import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';

type ListenKeyResponse = Awaited<ReturnType<USDMClient['getFuturesUserDataListenKey']>>;
type ConnectResult = Awaited<ReturnType<WebsocketClient['connect']>>;

const LISTEN_KEY_RESPONSE = { listenKey: 'listen-key-1' } as ListenKeyResponse;

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const holdTheFirstListenKeyRequest = (): { requested: Promise<void>; grant: () => void } => {
  const requested = createDeferred();
  const granted = createDeferred();
  vi.spyOn(USDMClient.prototype, 'getFuturesUserDataListenKey')
    .mockImplementationOnce(async () => {
      requested.resolve();
      await granted.promise;
      return LISTEN_KEY_RESPONSE;
    })
    .mockResolvedValue(LISTEN_KEY_RESPONSE);
  return { requested: requested.promise, grant: granted.resolve };
};

const createOwnerWithLiveFuturesWallets = async (count: number) => {
  const { user, session } = await createAuthenticatedUser();
  const wallets = [];
  for (let index = 0; index < count; index += 1) {
    wallets.push(await createTestWallet({
      userId: user.id,
      name: `Futures ${index}`,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey: 'test-api-key',
      apiSecret: 'test-api-secret',
    }));
  }
  return { caller: createAuthenticatedCaller(user, session), wallets };
};

const readUserStreamWalletIds = async (): Promise<string[]> => {
  const streams = await createUnauthenticatedCaller().health.streams();
  return streams.userStream.wallets.map((wallet) => wallet.walletId);
};

describe('futures user stream of a wallet deleted while the sweep subscribes', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.mocked(createBinanceFuturesClient).mockClear();
    vi.spyOn(WebsocketClient.prototype, 'connect').mockImplementation(
      async (wsKey) => ({ wsKey, ws: {} }) as ConnectResult,
    );
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });

  afterEach(() => {
    binanceFuturesUserStreamService.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('closes the stream when the wallet is deleted while its subscription is in flight', async () => {
    const { caller, wallets: [wallet] } = await createOwnerWithLiveFuturesWallets(1);
    const listenKey = holdTheFirstListenKeyRequest();
    const closeAll = vi.spyOn(WebsocketClient.prototype, 'closeAll');

    const sweeping = binanceFuturesUserStreamService.start();
    await listenKey.requested;
    await caller.wallet.delete({ id: wallet!.id });
    listenKey.grant();
    await sweeping;

    expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet!.id)).toBe(false);
    expect(await readUserStreamWalletIds()).toEqual([]);
    expect(closeAll).toHaveBeenCalledWith(true);
  });

  it('closes the stream of a wallet deleted after the sweep read the list and before its turn', async () => {
    const { caller, wallets } = await createOwnerWithLiveFuturesWallets(2);
    const listenKey = holdTheFirstListenKeyRequest();

    const sweeping = binanceFuturesUserStreamService.start();
    await listenKey.requested;
    const subscribingFirst = vi.mocked(createBinanceFuturesClient).mock.calls[0]![0] as { id: string };
    const stillWaitingItsTurn = wallets.find((wallet) => wallet.id !== subscribingFirst.id)!;
    await caller.wallet.delete({ id: stillWaitingItsTurn.id });
    listenKey.grant();
    await sweeping;

    expect(await readUserStreamWalletIds()).toEqual([subscribingFirst.id]);
    expect(binanceFuturesUserStreamService.isWalletSubscribed(stillWaitingItsTurn.id)).toBe(false);
  });

  it('keeps the stream of a wallet that still exists after the sweep', async () => {
    const { wallets: [wallet] } = await createOwnerWithLiveFuturesWallets(1);
    vi.spyOn(USDMClient.prototype, 'getFuturesUserDataListenKey').mockResolvedValue(LISTEN_KEY_RESPONSE);

    await binanceFuturesUserStreamService.start();

    expect(await readUserStreamWalletIds()).toEqual([wallet!.id]);
  });
});
