import { once } from 'node:events';
import type { USDMClient, WebsocketClient } from 'binance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../db/schema';
import { pendingWorkToRun, startLocalUserStreamEndpoint } from '../helpers/local-user-stream-endpoint';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const mockHandleOrderUpdate = vi.fn();
const mockEmitStreamReconnected = vi.fn();
const mockSyncWalletIncome = vi.fn();

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: vi.fn((): Partial<USDMClient> => ({
    getCurrentPositionMode: vi.fn().mockResolvedValue({ dualSidePosition: false }),
  })),
}));

vi.mock('../../services/account/encryption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/account/encryption')>()),
  decryptApiKey: vi.fn((encrypted: string) => encrypted),
}));

vi.mock('../../services/user-stream/handle-order-update', () => ({
  handleOrderUpdate: (...args: unknown[]) => mockHandleOrderUpdate(...args),
}));

vi.mock('../../services/income-events/syncFromBinance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/income-events/syncFromBinance')>()),
  syncWalletIncome: (...args: unknown[]) => mockSyncWalletIncome(...args),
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

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { orderSyncService } from '../../services/order-sync/order-sync';
import { positionSyncService } from '../../services/position-sync/position-sync';

type PositionSyncResult = Awaited<ReturnType<typeof positionSyncService.syncWallet>>;
type OrderSyncResult = Awaited<ReturnType<typeof orderSyncService.syncWallet>>;

const API_KEY = 'streamwallet';
const SDK_RECONNECT_DELAY_MS = 500;
const SDK_RESPAWN_DELAY_MS = 2_000;
const LISTEN_KEY_EXPIRED_EVENT = { e: 'listenKeyExpired', E: 1, listenKey: `${API_KEY}.1` };
const ORDER_EVENT = { e: 'ORDER_TRADE_UPDATE', E: 1, T: 1, o: { s: 'BTCUSDT', i: 1, X: 'NEW' } };

const createLiveFuturesWallet = async (): Promise<Wallet> => {
  const { user } = await createAuthenticatedUser();
  return createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: API_KEY,
    apiSecret: 'test-api-secret',
  });
};

describe('the futures user stream client of a wallet', () => {
  let endpoint: Awaited<ReturnType<typeof startLocalUserStreamEndpoint>>;
  let service: BinanceFuturesUserStreamService;
  let rendererTold: Array<() => void>;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    rendererTold = [];
    mockHandleOrderUpdate.mockReset().mockResolvedValue(undefined);
    mockEmitStreamReconnected.mockReset().mockImplementation(() => rendererTold.shift()?.());
    mockSyncWalletIncome.mockReset().mockResolvedValue({ fetched: 0, inserted: 0, linked: 0 });
    vi.spyOn(positionSyncService, 'syncWallet').mockResolvedValue({
      changes: { orphanedPositions: [], unknownPositions: [], updatedPositions: [], balanceUpdated: false },
    } as unknown as PositionSyncResult);
    vi.spyOn(orderSyncService, 'syncWallet').mockResolvedValue({ synced: false, orphanOrders: [], fixedOrders: [] } as unknown as OrderSyncResult);
    endpoint = await startLocalUserStreamEndpoint();
    service = new BinanceFuturesUserStreamService();
  });

  afterEach(async () => {
    service.stop();
    await endpoint.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const theRendererToBeTold = (): Promise<void> => new Promise((resolve) => rendererTold.push(resolve));

  const clientOf = (walletId: string): WebsocketClient => {
    const connection = service.connections.get(walletId);
    if (!connection) throw new Error(`No user stream connection for wallet ${walletId}`);
    return connection.wsClient;
  };

  const expireTheListenKey = async (): Promise<void> => {
    const told = theRendererToBeTold();
    endpoint.send(LISTEN_KEY_EXPIRED_EVENT);
    await told;
    await pendingWorkToRun();
  };

  const reasonsToldToTheRenderer = (): string[] =>
    mockEmitStreamReconnected.mock.calls.map(([, payload]) => (payload as { reason: string }).reason);

  it('is recovered by the SDK alone after a listen key expiry: same client, one live socket, a fresh key', async () => {
    const wallet = await createLiveFuturesWallet();
    await service.subscribeWallet(wallet);
    const clientBeforeTheExpiry = clientOf(wallet.id);

    await expireTheListenKey();
    endpoint.send(ORDER_EVENT);
    await endpoint.messagesReceived.whenItReaches(2);
    await pendingWorkToRun();

    expect(clientOf(wallet.id)).toBe(clientBeforeTheExpiry);
    expect(endpoint.liveSockets()).toHaveLength(1);
    expect(endpoint.listenKeyRequests.count).toBe(2);
    expect(mockHandleOrderUpdate).toHaveBeenCalledTimes(1);
  });

  it('runs the full sync after a listen key expiry and then tells the renderer once, with the expiry as the reason', async () => {
    const wallet = await createLiveFuturesWallet();
    await service.subscribeWallet(wallet);

    await expireTheListenKey();

    expect(positionSyncService.syncWallet).toHaveBeenCalledTimes(1);
    expect(orderSyncService.syncWallet).toHaveBeenCalledTimes(1);
    expect(mockSyncWalletIncome).toHaveBeenCalledTimes(1);
    expect(mockEmitStreamReconnected.mock.calls).toEqual([
      [wallet.id, { source: 'user', reason: 'listenkey_expired', down: { from: expect.any(Number), to: expect.any(Number) } }],
    ]);
    expect(mockEmitStreamReconnected.mock.invocationCallOrder[0]).toBeGreaterThan(mockSyncWalletIncome.mock.invocationCallOrder[0]!);
  });

  it('reports an ordinary reconnect that follows a recovered expiry as an ordinary one', async () => {
    const wallet = await createLiveFuturesWallet();
    await service.subscribeWallet(wallet);
    await expireTheListenKey();

    const told = theRendererToBeTold();
    endpoint.dropLiveSockets();
    await told;

    expect(reasonsToldToTheRenderer()).toEqual(['listenkey_expired', 'reconnected']);
  });

  it('ends with no live socket and reaches no handler when the wallet is removed while its stream is retrying', async () => {
    const wallet = await createLiveFuturesWallet();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await service.subscribeWallet(wallet);
    const client = clientOf(wallet.id);

    endpoint.refuseListenKeys();
    const socketLost = once(client, 'reconnecting');
    endpoint.dropLiveSockets();
    await socketLost;
    const listenKeyRefused = once(client, 'exception');
    vi.advanceTimersByTime(SDK_RECONNECT_DELAY_MS);
    await listenKeyRefused;
    await pendingWorkToRun();

    service.unsubscribeWallet(wallet.id);
    endpoint.grantListenKeysAfter(Promise.resolve());
    vi.advanceTimersByTime(SDK_RESPAWN_DELAY_MS);
    await endpoint.reconnections.whenItReaches(1);
    const lateSocket = endpoint.sockets.at(-1)!;
    lateSocket.send(JSON.stringify(ORDER_EVENT), () => undefined);
    lateSocket.ping(() => undefined);
    const lateSocketEnd = await Promise.race([
      once(lateSocket, 'close').then(() => 'closed'),
      once(lateSocket, 'pong').then(() => 'live'),
    ]);
    await pendingWorkToRun();

    expect({ lateSocketEnd, handledEvents: mockHandleOrderUpdate.mock.calls.length }).toEqual({ lateSocketEnd: 'closed', handledEvents: 0 });
    expect(endpoint.liveSockets()).toHaveLength(0);
    expect(service.isWalletSubscribed(wallet.id)).toBe(false);
  });
});
