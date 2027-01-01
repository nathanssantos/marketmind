import { createServer } from 'http';
import type { AddressInfo } from 'net';
import {
  CLIENT_TO_SERVER_EVENTS,
  ROOMS,
  SERVER_TO_CLIENT_EVENTS,
  type KlineSubscribePayload,
  type KlineUpdatePayload,
  type StreamHealthPayload,
} from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectSocketIoTestClient, type SocketIoTestClient } from '../helpers/socket-io-test-client';
import { binanceFuturesKlineStreamService, binanceKlineStreamService } from '../../services/binance/binance-kline-stream';
import { WebSocketService } from '../../services/websocket';
import { ROOM_HANDLERS } from '../../services/websocket-rooms';

const { mockOn, mockCloseAll, mockUnsubscribe } = vi.hoisted(() => ({
  mockOn: vi.fn(),
  mockCloseAll: vi.fn(),
  mockUnsubscribe: vi.fn(),
}));

vi.mock('binance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('binance')>();
  return {
    ...actual,
    WebsocketClient: class MockWebsocketClient {
      on = mockOn;
      closeAll = mockCloseAll;
      subscribeSpotKline = vi.fn();
      subscribeKlines = vi.fn();
      unsubscribe = mockUnsubscribe;
    },
  };
});

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../services/account/auth', () => ({
  validateSession: async (id: string) => ({ session: { id, expiresAt: new Date(Date.now() + SESSION_MS) }, user: { id: 'user-1' } }),
}));

vi.mock('../../services/binance/binance-price-stream', () => ({
  binancePriceStreamService: { subscribeSymbol: vi.fn() },
}));

vi.mock('../../services/binance/binance-agg-trade-stream', () => ({
  binanceAggTradeStreamService: { subscribe: vi.fn() },
}));

vi.mock('../../services/binance/binance-book-ticker-stream', () => ({
  binanceBookTickerStreamService: { subscribe: vi.fn() },
}));

vi.mock('../../services/binance/binance-mark-price-stream', () => ({
  binanceMarkPriceStreamService: { subscribe: vi.fn() },
}));

vi.mock('../../services/binance/binance-depth-stream', () => ({
  binanceDepthStreamService: { subscribe: vi.fn() },
}));

vi.mock('../../db', () => ({
  db: {
    query: { klines: { findFirst: vi.fn().mockResolvedValue(null) } },
    insert: vi.fn(() => ({ values: vi.fn(() => Promise.resolve()) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(() => Promise.resolve()) })) })),
  },
}));

const LOOPBACK_HOST = '127.0.0.1';
const SESSION_MS = 1000 * 60 * 60 * 24;
const SESSION_COOKIE = 'session=session-1';
const ANY_FREE_PORT = 0;
const RECONNECTS = 3;
const WATCHED_KLINE_AT_MS = 45_000;
const WATCHDOG_TICK_MS = 15_000;
const BTC_FUTURES_TOPIC = 'btcusdt@kline_1h';
const FUTURES_KLINE_CONNECTION = 'usdmMarket';
const SILENCE_UNTIL_FORCED_RECONNECT_MS = 76_000;
const KLINE_OPEN_TIME = 1_700_000_000_000;
const KLINE_CLOSE_TIME = 1_700_003_599_999;

const BTC_FUTURES: KlineSubscribePayload = { symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES' };
const ETH_FUTURES: KlineSubscribePayload = { symbol: 'ETHUSDT', interval: '1h', marketType: 'FUTURES' };
const BTC_SPOT: KlineSubscribePayload = { symbol: 'BTCUSDT', interval: '4h', marketType: 'SPOT' };
const BTC_SPOT_ON_THE_FUTURES_INTERVAL: KlineSubscribePayload = { ...BTC_FUTURES, marketType: 'SPOT' };

type SdkListener = (payload: unknown) => void;

describe('kline stream holders over the websocket', () => {
  let service: WebSocketService;
  let port: number;
  let clients: SocketIoTestClient[];

  const connect = async (): Promise<SocketIoTestClient> => {
    const client = await connectSocketIoTestClient(port, SESSION_COOKIE);
    clients.push(client);
    return client;
  };

  const subscribe = (client: SocketIoTestClient, target: KlineSubscribePayload): void =>
    client.emit(CLIENT_TO_SERVER_EVENTS.subscribeKlines, target);

  const unsubscribe = (client: SocketIoTestClient, target: KlineSubscribePayload): void =>
    client.emit(CLIENT_TO_SERVER_EVENTS.unsubscribeKlines, target);

  const roomSize = (target: KlineSubscribePayload): number =>
    service.getIO().sockets.adapter.rooms.get(ROOMS.klines(target.symbol, target.interval, target.marketType))?.size ?? 0;

  const connectedSockets = (): number => service.getIO().sockets.sockets.size;

  const streamFor = (target: KlineSubscribePayload) =>
    target.marketType === 'SPOT' ? binanceKlineStreamService : binanceFuturesKlineStreamService;

  const holders = (target: KlineSubscribePayload): number =>
    streamFor(target)
      .getActiveSubscriptions()
      .find((sub) => sub.symbol === target.symbol && sub.interval === target.interval)?.clients ?? 0;

  const untilRoomSize = (target: KlineSubscribePayload, size: number): Promise<void> =>
    vi.waitFor(() => expect(roomSize(target)).toBe(size));

  const untilConnectedSockets = (count: number): Promise<void> =>
    vi.waitFor(() => expect(connectedSockets()).toBe(count));

  const klineOf = (target: KlineSubscribePayload, close: string): KlineUpdatePayload => ({
    symbol: target.symbol,
    interval: target.interval,
    marketType: target.marketType ?? 'FUTURES',
    openTime: KLINE_OPEN_TIME,
    closeTime: KLINE_CLOSE_TIME,
    open: '50000',
    high: '50500',
    low: '49500',
    close,
    volume: '1000',
    quoteVolume: '50000000',
    trades: 5000,
    takerBuyBaseVolume: '500',
    takerBuyQuoteVolume: '25000000',
    isClosed: false,
    timestamp: KLINE_OPEN_TIME,
  });

  const healthOf = (target: KlineSubscribePayload, status: StreamHealthPayload['status']): StreamHealthPayload => ({
    symbol: target.symbol,
    interval: target.interval,
    marketType: target.marketType === 'SPOT' ? 'SPOT' : 'FUTURES',
    status,
    lastMessageAt: KLINE_OPEN_TIME,
  });

  const receivedKlineCloses = (client: SocketIoTestClient): string[] =>
    client.received
      .filter(({ event }) => event === SERVER_TO_CLIENT_EVENTS.klineUpdate)
      .map(({ payload }) => (payload as KlineUpdatePayload).close);

  const receivedHealth = (client: SocketIoTestClient): Array<[string, string]> =>
    client.received
      .filter(({ event }) => event === SERVER_TO_CLIENT_EVENTS.streamHealth)
      .map(({ payload }) => {
        const health = payload as StreamHealthPayload;
        return [health.marketType, health.status];
      });

  const watchEachMarketOfBtc = async (): Promise<{ futuresWatcher: SocketIoTestClient; spotWatcher: SocketIoTestClient }> => {
    const futuresWatcher = await connect();
    const spotWatcher = await connect();
    subscribe(futuresWatcher, BTC_FUTURES);
    subscribe(spotWatcher, BTC_SPOT_ON_THE_FUTURES_INTERVAL);
    subscribe(futuresWatcher, ETH_FUTURES);
    subscribe(spotWatcher, ETH_FUTURES);
    await untilRoomSize(ETH_FUTURES, 2);
    return { futuresWatcher, spotWatcher };
  };

  const deliverFuturesKline = (target: KlineSubscribePayload): void => {
    const registrations = mockOn.mock.calls.filter((call) => call[0] === 'message');
    const futuresListener = registrations[registrations.length - 1]![1] as SdkListener;
    futuresListener({
      e: 'kline',
      k: {
        s: target.symbol,
        i: target.interval,
        t: KLINE_OPEN_TIME,
        T: KLINE_CLOSE_TIME,
        o: '50000',
        h: '50500',
        l: '49500',
        c: '50200',
        v: '1000',
        q: '50000000',
        n: 5000,
        V: '500',
        Q: '25000000',
        x: false,
      },
    });
  };

  const stayQuietOnEthWhileBtcFlows = (): void => {
    vi.advanceTimersByTime(WATCHED_KLINE_AT_MS);
    deliverFuturesKline(BTC_FUTURES);
    vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS - WATCHED_KLINE_AT_MS);
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    clients = [];
    binanceKlineStreamService.start();
    binanceFuturesKlineStreamService.start();
    const httpServer = createServer();
    service = new WebSocketService(httpServer, ROOM_HANDLERS);
    await new Promise<void>((resolve) => httpServer.listen(ANY_FREE_PORT, LOOPBACK_HOST, resolve));
    port = (httpServer.address() as AddressInfo).port;
  });

  afterEach(async () => {
    for (const client of clients) client.drop();
    await service.getIO().close();
    binanceKlineStreamService.stop();
    binanceFuturesKlineStreamService.stop();
    vi.useRealTimers();
  });

  it('releases the stream when the only client unsubscribes', async () => {
    const client = await connect();
    subscribe(client, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 1);
    expect(holders(BTC_FUTURES)).toBe(1);

    unsubscribe(client, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 0);

    expect(holders(BTC_FUTURES)).toBe(0);
  });

  it.each([
    ['futures', BTC_FUTURES],
    ['spot', BTC_SPOT],
  ])('releases the %s stream when the only client drops its socket', async (_market, target) => {
    const client = await connect();
    subscribe(client, target);
    await untilRoomSize(target, 1);
    expect(holders(target)).toBe(1);

    client.drop();
    await untilConnectedSockets(0);

    expect(holders(target)).toBe(0);
  });

  it('releases every stream a dropped socket was holding', async () => {
    const client = await connect();
    subscribe(client, BTC_FUTURES);
    subscribe(client, ETH_FUTURES);
    subscribe(client, BTC_SPOT);
    await untilRoomSize(BTC_SPOT, 1);
    expect([holders(BTC_FUTURES), holders(ETH_FUTURES), holders(BTC_SPOT)]).toEqual([1, 1, 1]);

    client.drop();
    await untilConnectedSockets(0);

    expect([holders(BTC_FUTURES), holders(ETH_FUTURES), holders(BTC_SPOT)]).toEqual([0, 0, 0]);
  });

  it('holds the spot and the futures stream of one symbol and interval separately', async () => {
    const client = await connect();
    subscribe(client, BTC_FUTURES);
    subscribe(client, BTC_SPOT_ON_THE_FUTURES_INTERVAL);
    subscribe(client, ETH_FUTURES);
    await untilRoomSize(ETH_FUTURES, 1);
    expect([holders(BTC_FUTURES), holders(BTC_SPOT_ON_THE_FUTURES_INTERVAL)]).toEqual([1, 1]);

    client.drop();
    await untilConnectedSockets(0);

    expect([holders(BTC_FUTURES), holders(BTC_SPOT_ON_THE_FUTURES_INTERVAL)]).toEqual([0, 0]);
  });

  it('keeps the stream for the client that stays when another one unsubscribes', async () => {
    const staying = await connect();
    const leaving = await connect();
    subscribe(staying, BTC_FUTURES);
    subscribe(leaving, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 2);
    expect(holders(BTC_FUTURES)).toBe(2);

    unsubscribe(leaving, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 1);

    expect(holders(BTC_FUTURES)).toBe(1);
  });

  it('keeps the stream for the client that stays when another one drops its socket', async () => {
    const staying = await connect();
    const dropping = await connect();
    subscribe(staying, BTC_FUTURES);
    subscribe(dropping, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 2);

    dropping.drop();
    await untilConnectedSockets(1);

    expect(holders(BTC_FUTURES)).toBe(1);
  });

  it('holds the stream once however many times a client reconnects and subscribes again', async () => {
    let client = await connect();
    subscribe(client, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 1);

    for (let reconnect = 0; reconnect < RECONNECTS; reconnect++) {
      client.drop();
      await untilConnectedSockets(0);
      client = await connect();
      subscribe(client, BTC_FUTURES);
      await untilRoomSize(BTC_FUTURES, 1);
    }

    expect(holders(BTC_FUTURES)).toBe(1);
  });

  it('holds the stream once when the same socket subscribes twice', async () => {
    const client = await connect();
    subscribe(client, BTC_FUTURES);
    subscribe(client, BTC_FUTURES);
    subscribe(client, ETH_FUTURES);
    await untilRoomSize(ETH_FUTURES, 1);

    expect(holders(BTC_FUTURES)).toBe(1);
  });

  it('releases a hold taken without a market type when the unsubscribe names futures', async () => {
    const client = await connect();
    subscribe(client, { symbol: BTC_FUTURES.symbol, interval: BTC_FUTURES.interval });
    await untilRoomSize(BTC_FUTURES, 1);
    expect(holders(BTC_FUTURES)).toBe(1);

    unsubscribe(client, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 0);

    expect(holders(BTC_FUTURES)).toBe(0);
  });

  it('unsubscribes on the exchange only after the last socket holding a stream is gone', async () => {
    const staying = await connect();
    const dropping = await connect();
    subscribe(staying, BTC_FUTURES);
    subscribe(dropping, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 2);

    dropping.drop();
    await untilConnectedSockets(1);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);
    expect(mockUnsubscribe).not.toHaveBeenCalled();

    staying.drop();
    await untilConnectedSockets(0);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe).toHaveBeenCalledWith([BTC_FUTURES_TOPIC], FUTURES_KLINE_CONNECTION);
  });

  it('keeps a stream held by a backend consumer when a client that never subscribed unsubscribes', async () => {
    binanceFuturesKlineStreamService.subscribe(BTC_FUTURES.symbol, BTC_FUTURES.interval);
    const client = await connect();

    unsubscribe(client, BTC_FUTURES);
    subscribe(client, ETH_FUTURES);
    await untilRoomSize(ETH_FUTURES, 1);

    expect(holders(BTC_FUTURES)).toBe(1);
  });

  it('keeps a stream held by a backend consumer when the client sharing it drops its socket', async () => {
    binanceFuturesKlineStreamService.subscribe(BTC_FUTURES.symbol, BTC_FUTURES.interval);
    const client = await connect();
    subscribe(client, BTC_FUTURES);
    await untilRoomSize(BTC_FUTURES, 1);
    expect(holders(BTC_FUTURES)).toBe(2);

    client.drop();
    await untilConnectedSockets(0);

    expect(holders(BTC_FUTURES)).toBe(1);
  });

  it('keeps a client in the futures room when it leaves the spot room of the same symbol and interval', async () => {
    const client = await connect();
    subscribe(client, BTC_FUTURES);
    subscribe(client, BTC_SPOT_ON_THE_FUTURES_INTERVAL);
    unsubscribe(client, BTC_SPOT_ON_THE_FUTURES_INTERVAL);
    subscribe(client, ETH_FUTURES);
    await untilRoomSize(ETH_FUTURES, 1);

    service.emitKlineUpdate(klineOf(BTC_FUTURES, '100'));

    await vi.waitFor(() => expect(receivedKlineCloses(client)).toEqual(['100']));
  });

  it('delivers a kline only to the clients watching its market', async () => {
    const { futuresWatcher, spotWatcher } = await watchEachMarketOfBtc();

    service.emitKlineUpdate(klineOf(BTC_SPOT_ON_THE_FUTURES_INTERVAL, '200'));
    service.emitKlineUpdate(klineOf(BTC_FUTURES, '100'));
    service.emitKlineUpdate(klineOf(BTC_SPOT_ON_THE_FUTURES_INTERVAL, '201'));
    await vi.waitFor(() => expect(receivedKlineCloses(futuresWatcher)).toContain('100'));
    await vi.waitFor(() => expect(receivedKlineCloses(spotWatcher)).toContain('201'));

    expect(receivedKlineCloses(futuresWatcher)).toEqual(['100']);
    expect(receivedKlineCloses(spotWatcher)).toEqual(['200', '201']);
  });

  it('delivers a stream health event only to the clients watching its market', async () => {
    const { futuresWatcher, spotWatcher } = await watchEachMarketOfBtc();

    service.emitStreamHealth(healthOf(BTC_SPOT_ON_THE_FUTURES_INTERVAL, 'degraded'));
    service.emitStreamHealth(healthOf(BTC_FUTURES, 'degraded'));
    service.emitStreamHealth(healthOf(BTC_SPOT_ON_THE_FUTURES_INTERVAL, 'healthy'));
    await vi.waitFor(() => expect(receivedHealth(futuresWatcher)).toContainEqual(['FUTURES', 'degraded']));
    await vi.waitFor(() => expect(receivedHealth(spotWatcher)).toContainEqual(['SPOT', 'healthy']));

    expect(receivedHealth(futuresWatcher)).toEqual([['FUTURES', 'degraded']]);
    expect(receivedHealth(spotWatcher)).toEqual([
      ['SPOT', 'degraded'],
      ['SPOT', 'healthy'],
    ]);
  });

  it('delivers futures klines to a client that subscribed without a market type', async () => {
    const client = await connect();
    subscribe(client, { symbol: BTC_FUTURES.symbol, interval: BTC_FUTURES.interval });
    subscribe(client, ETH_FUTURES);
    await untilRoomSize(ETH_FUTURES, 1);

    service.emitKlineUpdate(klineOf(BTC_FUTURES, '100'));

    await vi.waitFor(() => expect(receivedKlineCloses(client)).toEqual(['100']));
  });

  it('forces a reconnect of the market stream when a quiet stream is still held by a client', async () => {
    const watching = await connect();
    const holdingQuietStream = await connect();
    subscribe(watching, BTC_FUTURES);
    subscribe(holdingQuietStream, ETH_FUTURES);
    await untilRoomSize(BTC_FUTURES, 1);
    await untilRoomSize(ETH_FUTURES, 1);

    stayQuietOnEthWhileBtcFlows();

    expect(mockCloseAll).toHaveBeenCalledTimes(1);
  });

  it('forces no reconnect of a watched stream for a quiet stream whose only client dropped', async () => {
    const watching = await connect();
    const dropping = await connect();
    subscribe(watching, BTC_FUTURES);
    subscribe(dropping, ETH_FUTURES);
    await untilRoomSize(BTC_FUTURES, 1);
    await untilRoomSize(ETH_FUTURES, 1);

    dropping.drop();
    await untilConnectedSockets(1);
    stayQuietOnEthWhileBtcFlows();

    expect(mockCloseAll).not.toHaveBeenCalled();
    expect(holders(BTC_FUTURES)).toBe(1);
  });
});
