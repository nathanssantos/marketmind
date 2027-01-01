import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../db/schema';
import { pendingWorkToRun, startLocalUserStreamEndpoint } from '../helpers/local-user-stream-endpoint';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const mockGetCurrentPositionMode = vi.fn();
const mockHandleOrderUpdate = vi.fn();

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: vi.fn(() => ({ getCurrentPositionMode: mockGetCurrentPositionMode })),
}));

vi.mock('../../services/account/encryption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/account/encryption')>()),
  decryptApiKey: vi.fn((encrypted: string) => encrypted),
}));

vi.mock('../../services/user-stream/handle-order-update', () => ({
  handleOrderUpdate: (...args: unknown[]) => mockHandleOrderUpdate(...args),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';

const REFUSED_API_KEY = 'refusedwallet';
const ACCEPTED_API_KEYS = ['acceptedwallet1', 'acceptedwallet2'];
const WALLET_SUBSCRIPTION_SWEEP_MS = 60_000;
const SUBSCRIPTION_BOUND_MS = 30_000;
const SDK_RECONNECT_DELAY_MS = 500;
const ORDER_EVENT = { e: 'ORDER_TRADE_UPDATE', E: 1, T: 1, o: { s: 'BTCUSDT', i: 1, X: 'NEW' } };
const ONE_WAY_POSITION_MODE = { dualSidePosition: false };

const createLiveFuturesWallets = async (apiKeys: string[]): Promise<Wallet[]> => {
  const { user } = await createAuthenticatedUser();
  const wallets: Wallet[] = [];
  for (const apiKey of apiKeys) {
    wallets.push(await createTestWallet({
      userId: user.id,
      name: apiKey,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey,
      apiSecret: 'test-api-secret',
    }));
  }
  return wallets;
};

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

describe('a futures user stream whose first connection does not come up', () => {
  let endpoint: Awaited<ReturnType<typeof startLocalUserStreamEndpoint>>;
  let service: BinanceFuturesUserStreamService;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    mockGetCurrentPositionMode.mockReset().mockResolvedValue(ONE_WAY_POSITION_MODE);
    mockHandleOrderUpdate.mockReset().mockResolvedValue(undefined);
    endpoint = await startLocalUserStreamEndpoint();
    service = new BinanceFuturesUserStreamService();
  });

  afterEach(async () => {
    service.stop();
    await endpoint.stop();
    vi.useRealTimers();
  });

  const startOrRetryOfTheRefusedWallet = (): Promise<string> =>
    Promise.race([
      service.start().then(() => 'started'),
      endpoint.attemptsOf(REFUSED_API_KEY).whenItReaches(2).then(() => 'the refused client retried while the start was waiting'),
    ]);

  const sweepWhileTheEndpointRefuses = async (): Promise<void> => {
    const refusalsBefore = endpoint.refusals.count;
    vi.advanceTimersByTime(WALLET_SUBSCRIPTION_SWEEP_MS);
    await endpoint.refusals.whenItReaches(refusalsBefore + 1);
    await pendingWorkToRun();
  };

  it('starts, leaves the refused wallet unsubscribed and subscribes the wallets after it', async () => {
    endpoint.refuse(REFUSED_API_KEY);
    const [refused, ...accepted] = await createLiveFuturesWallets([REFUSED_API_KEY, ...ACCEPTED_API_KEYS]);

    expect(await startOrRetryOfTheRefusedWallet()).toBe('started');

    expect(service.isWalletSubscribed(refused!.id)).toBe(false);
    expect(accepted.map((wallet) => service.isWalletSubscribed(wallet.id))).toEqual([true, true]);
  });

  it('asks for one listen key per sweep while the endpoint stays down', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    endpoint.refuse(REFUSED_API_KEY);
    await service.start();
    await createLiveFuturesWallets([REFUSED_API_KEY]);

    await sweepWhileTheEndpointRefuses();
    await sweepWhileTheEndpointRefuses();
    await sweepWhileTheEndpointRefuses();
    vi.advanceTimersByTime(SDK_RECONNECT_DELAY_MS);
    await pendingWorkToRun();

    expect(endpoint.listenKeyRequests.count).toBe(3);
  });

  it('ends with one live socket and handles an account event once when the endpoint is back', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    endpoint.refuse(REFUSED_API_KEY);
    await service.start();
    const [wallet] = await createLiveFuturesWallets([REFUSED_API_KEY]);
    await sweepWhileTheEndpointRefuses();
    await sweepWhileTheEndpointRefuses();

    endpoint.accept(REFUSED_API_KEY);
    vi.advanceTimersByTime(WALLET_SUBSCRIPTION_SWEEP_MS);
    await endpoint.connections.whenItReaches(1);
    await pendingWorkToRun();
    const socketsThatReceiveTheEvent = endpoint.liveSockets().length;
    endpoint.send(ORDER_EVENT);
    await endpoint.messagesReceived.whenItReaches(socketsThatReceiveTheEvent);
    await pendingWorkToRun();

    expect(service.isWalletSubscribed(wallet!.id)).toBe(true);
    expect(endpoint.liveSockets()).toHaveLength(1);
    expect(mockHandleOrderUpdate).toHaveBeenCalledTimes(1);
  });

  it('starts when the listen key request never answers and closes the client if the answer comes later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const listenKeyAnswer = createDeferred();
    endpoint.grantListenKeysAfter(listenKeyAnswer.promise);
    const [wallet] = await createLiveFuturesWallets([ACCEPTED_API_KEYS[0]!]);

    const starting = service.start().then(() => 'started');
    await endpoint.listenKeyRequests.whenItReaches(1);
    vi.advanceTimersByTime(SUBSCRIPTION_BOUND_MS);

    expect(await Promise.race([starting, pendingWorkToRun().then(() => 'still waiting')])).toBe('started');
    expect(service.isWalletSubscribed(wallet!.id)).toBe(false);

    listenKeyAnswer.resolve();
    await endpoint.connections.whenItReaches(1);
    const [lateSocket] = endpoint.sockets;
    lateSocket!.ping();
    const lateSocketEnd = await Promise.race([
      once(lateSocket!, 'close').then(() => 'closed'),
      once(lateSocket!, 'pong').then(() => 'live'),
    ]);
    expect(lateSocketEnd).toBe('closed');
  });

  it('starts when the position mode request never answers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const positionModeRequested = createDeferred();
    mockGetCurrentPositionMode.mockImplementation(() => {
      positionModeRequested.resolve();
      return new Promise(() => undefined);
    });
    const [wallet] = await createLiveFuturesWallets([ACCEPTED_API_KEYS[0]!]);

    const starting = service.start().then(() => 'started');
    await positionModeRequested.promise;
    vi.advanceTimersByTime(SUBSCRIPTION_BOUND_MS);

    expect(await Promise.race([starting, pendingWorkToRun().then(() => 'still waiting')])).toBe('started');
    expect(service.isWalletSubscribed(wallet!.id)).toBe(false);
    expect(endpoint.listenKeyRequests.count).toBe(0);
  });

  it('opens one stream for a wallet that a second caller subscribes while the first is still connecting', async () => {
    const listenKeyAnswer = createDeferred();
    endpoint.grantListenKeysAfter(listenKeyAnswer.promise);
    const [wallet] = await createLiveFuturesWallets([ACCEPTED_API_KEYS[0]!]);

    const first = service.subscribeWallet(wallet!);
    await endpoint.listenKeyRequests.whenItReaches(1);
    const second = service.subscribeWallet(wallet!);
    listenKeyAnswer.resolve();
    await Promise.all([first, second]);

    expect(endpoint.listenKeyRequests.count).toBe(1);
    expect(endpoint.liveSockets()).toHaveLength(1);
    expect(service.isWalletSubscribed(wallet!.id)).toBe(true);
  });
});
