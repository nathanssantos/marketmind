import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { USDMClient, WebsocketClient } from 'binance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../db/schema';
import { pendingWorkToRun, startLocalUserStreamEndpoint } from '../helpers/local-user-stream-endpoint';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const mockEmitStreamReconnected = vi.fn();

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

vi.mock('../../services/income-events/syncFromBinance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/income-events/syncFromBinance')>()),
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({ emitStreamReconnected: mockEmitStreamReconnected }),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { logger } from '../../logging/logger';
import { orderSyncService } from '../../services/order-sync/order-sync';
import { positionSyncService } from '../../services/position-sync/position-sync';

type PositionSyncResult = Awaited<ReturnType<typeof positionSyncService.syncWallet>>;
type OrderSyncResult = Awaited<ReturnType<typeof orderSyncService.syncWallet>>;
type RestOptionsSource = { getRestClientOptions: () => object };
type ListenKeyAnswer = (request: IncomingMessage, response: ServerResponse) => void;

const LOOPBACK_HOST = '127.0.0.1';
const HTTP_UNAUTHORIZED = 401;
const FIRST_KEY = 'walleta';
const SECOND_KEY = 'walletb';
const SDK_KEEP_ALIVE_MS = 1000 * 60 * 50;
const SDK_KEEP_ALIVE_RETRY_MS = 15_000;
const SDK_RESPAWN_DELAY_MS = 2_000;
const RESPAWN_ROUNDS = 3;

const apiKeyOf = (request: IncomingMessage): string => String(request.headers['x-mbx-apikey']);

const startListenKeyEndpoint = async () => {
  const calls: Array<{ apiKey: string; method: string }> = [];
  const requests: IncomingMessage[] = [];

  const grant: ListenKeyAnswer = (request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ listenKey: `${apiKeyOf(request)}.${calls.length}` }));
  };
  const refuse: ListenKeyAnswer = (_request, response) => {
    response.statusCode = HTTP_UNAUTHORIZED;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' }));
  };
  const hold: ListenKeyAnswer = () => undefined;

  let answer = grant;
  const server = createServer((request, response) => {
    calls.push({ apiKey: apiKeyOf(request), method: request.method ?? '' });
    requests.push(request);
    answer(request, response);
  });
  server.listen(0, LOOPBACK_HOST);
  await once(server, 'listening');

  return {
    baseUrl: `http://${LOOPBACK_HOST}:${(server.address() as AddressInfo).port}`,
    requests,
    methodsOf: (apiKey: string): string[] => calls.filter((call) => call.apiKey === apiKey).map(({ method }) => method),
    grantKeys: (): void => { answer = grant; },
    refuseKeys: (): void => { answer = refuse; },
    holdAnswers: (): void => { answer = hold; },
    stop: async (): Promise<void> => {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    },
  };
};

const createLiveFuturesWallet = async (apiKey: string): Promise<Wallet> => {
  const { user } = await createAuthenticatedUser({ email: `${apiKey}@example.com` });
  return createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey, apiSecret: 'test-api-secret' });
};

describe('the REST calls of a futures user stream client', () => {
  let streams: Awaited<ReturnType<typeof startLocalUserStreamEndpoint>>;
  let rest: Awaited<ReturnType<typeof startListenKeyEndpoint>>;
  let service: BinanceFuturesUserStreamService;
  let keepAlives: Array<() => Promise<void>>;
  let retriesScheduled: number;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    mockEmitStreamReconnected.mockReset();
    vi.spyOn(positionSyncService, 'syncWallet').mockResolvedValue({
      changes: { orphanedPositions: [], unknownPositions: [], updatedPositions: [], balanceUpdated: false },
    } as unknown as PositionSyncResult);
    vi.spyOn(orderSyncService, 'syncWallet').mockResolvedValue({ synced: false, orphanOrders: [], fixedOrders: [] } as unknown as OrderSyncResult);

    streams = await startLocalUserStreamEndpoint();
    vi.mocked(USDMClient.prototype.getFuturesUserDataListenKey).mockRestore();
    rest = await startListenKeyEndpoint();
    const restOptionsSource = WebsocketClient.prototype as unknown as RestOptionsSource;
    const realRestOptions = restOptionsSource.getRestClientOptions;
    vi.spyOn(restOptionsSource, 'getRestClientOptions').mockImplementation(function (this: RestOptionsSource) {
      return { ...realRestOptions.call(this), baseUrl: rest.baseUrl };
    });

    keepAlives = [];
    const realSetInterval = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((callback: () => Promise<void>, delay?: number) => {
      if (delay === SDK_KEEP_ALIVE_MS) keepAlives.push(callback);
      return realSetInterval(callback, delay);
    }) as typeof setInterval);

    service = new BinanceFuturesUserStreamService();
  });

  afterEach(async () => {
    service.stop();
    await streams.stop();
    await rest.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const controlRetryClock = (): void => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    retriesScheduled = 0;
    const fakeSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, delay?: number) => {
      if (delay === SDK_KEEP_ALIVE_RETRY_MS || delay === SDK_RESPAWN_DELAY_MS) retriesScheduled += 1;
      return fakeSetTimeout(callback, delay);
    }) as typeof setTimeout);
  };

  const nextRetryAfter = async (delay: number): Promise<void> => {
    const scheduledBefore = retriesScheduled;
    vi.advanceTimersByTime(delay);
    while (retriesScheduled === scheduledBefore) await pendingWorkToRun();
  };

  const runKeepAliveUntilTheRespawnLoop = async (): Promise<void> => {
    await Promise.all(keepAlives.map((keepAlive) => keepAlive()));
    await nextRetryAfter(SDK_KEEP_ALIVE_RETRY_MS);
    await nextRetryAfter(SDK_KEEP_ALIVE_RETRY_MS);
    for (let round = 0; round < RESPAWN_ROUNDS; round += 1) await nextRetryAfter(SDK_RESPAWN_DELAY_MS);
  };

  const theRendererToBeTold = (): Promise<void> => new Promise((resolve) => {
    mockEmitStreamReconnected.mockImplementationOnce(() => resolve());
  });

  it('never leave again once a wallet with a refused key is released, through the keep-alive, its retries and the respawn loop', async () => {
    const wallet = await createLiveFuturesWallet(FIRST_KEY);
    controlRetryClock();
    await service.subscribeWallet(wallet);
    rest.refuseKeys();
    const callsWhileInUse = rest.methodsOf(FIRST_KEY).length;

    service.unsubscribeWallet(wallet.id);
    await runKeepAliveUntilTheRespawnLoop();

    expect(callsWhileInUse).toBe(1);
    expect(rest.methodsOf(FIRST_KEY).slice(callsWhileInUse)).toEqual([]);
  });

  it('write no log line while the released client goes on retrying', async () => {
    const wallet = await createLiveFuturesWallet(FIRST_KEY);
    controlRetryClock();
    await service.subscribeWallet(wallet);
    rest.refuseKeys();
    service.unsubscribeWallet(wallet.id);
    const written = [
      ...(['trace', 'debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(logger, level)),
      ...(['log', 'info', 'warn', 'error', 'trace'] as const).map((level) => vi.spyOn(console, level)),
    ];

    await runKeepAliveUntilTheRespawnLoop();

    expect(written.flatMap((line) => line.mock.calls)).toEqual([]);
  });

  it('stop for the released wallet only, while another wallet keeps its listen key alive', async () => {
    const released = await createLiveFuturesWallet(FIRST_KEY);
    const kept = await createLiveFuturesWallet(SECOND_KEY);
    await service.subscribeWallet(released);
    await service.subscribeWallet(kept);

    service.unsubscribeWallet(released.id);
    await Promise.all(keepAlives.map((keepAlive) => keepAlive()));

    expect(keepAlives).toHaveLength(2);
    expect({ released: rest.methodsOf(FIRST_KEY), kept: rest.methodsOf(SECOND_KEY) }).toEqual({ released: ['POST'], kept: ['POST', 'PUT'] });
    expect(service.isWalletSubscribed(kept.id)).toBe(true);
  });

  it('go on for a client in use: the keep-alive, a reconnect and a listen key expiry', async () => {
    const wallet = await createLiveFuturesWallet(FIRST_KEY);
    await service.subscribeWallet(wallet);
    await keepAlives[0]!();

    const toldOfTheReconnect = theRendererToBeTold();
    streams.dropLiveSockets();
    await toldOfTheReconnect;

    const toldOfTheExpiry = theRendererToBeTold();
    streams.send({ e: 'listenKeyExpired', E: 1, listenKey: `${FIRST_KEY}.1` });
    await toldOfTheExpiry;
    await pendingWorkToRun();

    expect(rest.methodsOf(FIRST_KEY)).toEqual(['POST', 'PUT', 'POST', 'POST']);
    expect(streams.liveSockets()).toHaveLength(1);
    expect(mockEmitStreamReconnected.mock.calls.map(([, payload]) => (payload as { reason: string }).reason)).toEqual(['reconnected', 'listenkey_expired']);
  });

  it('are not needed to close the socket of a released wallet', async () => {
    const wallet = await createLiveFuturesWallet(FIRST_KEY);
    await service.subscribeWallet(wallet);
    rest.holdAnswers();
    const [socket] = streams.liveSockets();
    const closed = once(socket!, 'close');

    service.unsubscribeWallet(wallet.id);
    await closed;

    expect(streams.liveSockets()).toHaveLength(0);
    expect(rest.methodsOf(FIRST_KEY)).toEqual(['POST']);
  });

  it('are cut off when the wallet is released with one still unanswered', async () => {
    const wallet = await createLiveFuturesWallet(FIRST_KEY);
    await service.subscribeWallet(wallet);
    rest.holdAnswers();
    const keepAlive = keepAlives[0]!();
    while (rest.requests.length < 2) await pendingWorkToRun();
    const connectionLost = once(rest.requests[1]!.socket, 'close');

    service.unsubscribeWallet(wallet.id);
    await connectionLost;
    await keepAlive;

    expect(rest.methodsOf(FIRST_KEY)).toEqual(['POST', 'PUT']);
  });
});
