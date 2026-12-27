import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { USDMClient, WebsocketClient } from 'binance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSideSocket } from 'ws';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const mockEmitStreamReconnected = vi.fn();
const mockSyncWalletIncome = vi.fn();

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

vi.mock('../../services/income-events/syncFromBinance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/income-events/syncFromBinance')>()),
  syncWalletIncome: (...args: unknown[]) => mockSyncWalletIncome(...args),
}));

vi.mock('../../services/websocket', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/websocket')>();
  const ignoreEmission = (): void => {};
  const isEmitter = (property: string | symbol): boolean => typeof property === 'string' && property.startsWith('emit');
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitStreamReconnected') return mockEmitStreamReconnected;
      return isEmitter(property) ? ignoreEmission : undefined;
    },
  });
  return { ...actual, getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { orderSyncService } from '../../services/order-sync';
import { positionSyncService } from '../../services/position-sync';

type ListenKeyResponse = Awaited<ReturnType<USDMClient['getFuturesUserDataListenKey']>>;
type PositionSyncResult = Awaited<ReturnType<typeof positionSyncService.syncWallet>>;
type OrderSyncResult = Awaited<ReturnType<typeof orderSyncService.syncWallet>>;

const LOOPBACK_HOST = '127.0.0.1';
const TWO_HOURS_MS = 7_200_000;
const HEALTH_CHECK_INTERVAL_MS = 60_000;
const EVENT_THE_STREAM_IGNORES = { e: 'TRADE_LITE', E: 1 };

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const pendingMicrotasksToRun = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const startLocalExchangeSocket = async () => {
  const server = new WebSocketServer({ host: LOOPBACK_HOST, port: 0 });
  await once(server, 'listening');
  const sockets: ServerSideSocket[] = [];
  server.on('connection', (socket) => sockets.push(socket));

  return {
    url: `ws://${LOOPBACK_HOST}:${(server.address() as AddressInfo).port}`,
    dropTheLiveSocket: (): void => {
      for (const socket of sockets) socket.terminate();
    },
    sendToTheLiveSocket: (message: object): void => {
      for (const socket of sockets) if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    },
    close: async (): Promise<void> => {
      for (const socket of sockets) socket.terminate();
      server.close();
      await once(server, 'close');
    },
  };
};

const answerEachListenKeyRequestWithAFreshKey = (): void => {
  let issuedKeys = 0;
  vi.spyOn(USDMClient.prototype, 'getFuturesUserDataListenKey').mockImplementation(async () => {
    issuedKeys += 1;
    return { listenKey: `listenkey${issuedKeys}` } as ListenKeyResponse;
  });
};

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

const healthOf = (walletId: string) => {
  const health = binanceFuturesUserStreamService.getHealthSnapshot().find((wallet) => wallet.walletId === walletId);
  if (!health) throw new Error(`No user stream health for wallet ${walletId}`);
  return health;
};

const streamClientOf = (walletId: string): WebsocketClient => {
  const connection = binanceFuturesUserStreamService.connections.get(walletId);
  if (!connection) throw new Error(`No user stream connection for wallet ${walletId}`);
  return connection.wsClient;
};

describe('a futures user stream that reconnects', () => {
  let exchangeSocket: Awaited<ReturnType<typeof startLocalExchangeSocket>>;
  let syncAfterReconnectRan: ReturnType<typeof createDeferred>;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    mockEmitStreamReconnected.mockReset();
    syncAfterReconnectRan = createDeferred();
    mockSyncWalletIncome.mockReset().mockImplementation(async () => {
      syncAfterReconnectRan.resolve();
      return { fetched: 0, inserted: 0, linked: 0 };
    });
    exchangeSocket = await startLocalExchangeSocket();
    vi.spyOn(WebsocketClient.prototype, 'getWsUrl').mockResolvedValue(exchangeSocket.url);
    vi.spyOn(positionSyncService, 'syncWallet').mockResolvedValue({
      changes: { orphanedPositions: [], unknownPositions: [], updatedPositions: [], balanceUpdated: false },
    } as unknown as PositionSyncResult);
    vi.spyOn(orderSyncService, 'syncWallet').mockResolvedValue({ synced: false, orphanOrders: [], fixedOrders: [] } as unknown as OrderSyncResult);
    answerEachListenKeyRequestWithAFreshKey();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  });

  afterEach(async () => {
    binanceFuturesUserStreamService.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    await exchangeSocket.close();
  });

  const reconnectAfterTheSocketDrops = async (walletId: string): Promise<void> => {
    const reconnected = once(streamClientOf(walletId), 'reconnected');
    exchangeSocket.dropTheLiveSocket();
    await reconnected;
    await syncAfterReconnectRan.promise;
    await pendingMicrotasksToRun();
  };

  it('reports the wallet healthy again once its stream has reconnected', async () => {
    const wallet = await createLiveFuturesWallet();
    await binanceFuturesUserStreamService.start();

    await reconnectAfterTheSocketDrops(wallet.id);

    expect(healthOf(wallet.id).healthStatus).toBe('healthy');
  });

  it('keeps the wallet healthy at the next health check when the reconnect follows a long silence', async () => {
    const wallet = await createLiveFuturesWallet();
    await binanceFuturesUserStreamService.start();
    vi.setSystemTime(Date.now() + TWO_HOURS_MS);
    vi.advanceTimersByTime(HEALTH_CHECK_INTERVAL_MS);
    expect(healthOf(wallet.id).healthStatus).toBe('degraded');

    await reconnectAfterTheSocketDrops(wallet.id);
    vi.advanceTimersByTime(HEALTH_CHECK_INTERVAL_MS);

    expect(healthOf(wallet.id).healthStatus).toBe('healthy');
    expect(healthOf(wallet.id).silenceMs).toBeLessThanOrEqual(HEALTH_CHECK_INTERVAL_MS);
  });

  it('tells the renderer once, after the sync has run, with the silence that ended', async () => {
    const wallet = await createLiveFuturesWallet();
    await binanceFuturesUserStreamService.start();
    vi.setSystemTime(Date.now() + TWO_HOURS_MS);

    await reconnectAfterTheSocketDrops(wallet.id);

    expect(mockEmitStreamReconnected.mock.calls).toEqual([
      [wallet.id, { source: 'user', reason: 'reconnected', silenceMs: TWO_HOURS_MS }],
    ]);
    expect(mockEmitStreamReconnected.mock.invocationCallOrder[0]).toBeGreaterThan(mockSyncWalletIncome.mock.invocationCallOrder[0]!);
  });

  it('does not tell the renderer a second time when the first account event arrives after the reconnect', async () => {
    const wallet = await createLiveFuturesWallet();
    await binanceFuturesUserStreamService.start();
    await reconnectAfterTheSocketDrops(wallet.id);
    const eventHandled = once(streamClientOf(wallet.id), 'message');

    exchangeSocket.sendToTheLiveSocket(EVENT_THE_STREAM_IGNORES);
    await eventHandled;
    await pendingMicrotasksToRun();

    expect(mockEmitStreamReconnected.mock.calls.map(([, payload]) => (payload as { reason: string }).reason)).toEqual(['reconnected']);
  });
});
