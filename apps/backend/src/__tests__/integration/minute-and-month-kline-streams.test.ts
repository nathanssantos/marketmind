import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { CLIENT_TO_SERVER_EVENTS, ROOMS, SERVER_TO_CLIENT_EVENTS, type KlineSubscribePayload, type KlineUpdatePayload } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { klines } from '../../db/schema';
import { IBKlineStream } from '../../exchange/interactive-brokers/kline-stream';
import { binanceFuturesKlineStreamService, binanceKlineStreamService } from '../../services/binance/binance-kline-stream';
import { ibKlineStreamService } from '../../services/klines/ib-kline-stream-service';
import { initializeWebSocket, type WebSocketService } from '../../services/websocket';
import { ROOM_HANDLERS } from '../../services/websocket-rooms';
import { connectSocketIoTestClient, type SocketIoTestClient } from '../helpers/socket-io-test-client';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser } from '../helpers/test-fixtures';

const exchangeStreams = vi.hoisted(() => {
  const openTopics = new Set<string>();
  const messageListeners = new Set<(message: unknown) => void>();
  return { openTopics, messageListeners };
});

vi.mock('binance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('binance')>()),
  WebsocketClient: class {
    on = (event: string, listener: (message: unknown) => void) => {
      if (event === 'message') exchangeStreams.messageListeners.add(listener);
    };
    closeAll = () => exchangeStreams.openTopics.clear();
    subscribeSpotKline = (symbol: string, interval: string) => exchangeStreams.openTopics.add(`${symbol.toLowerCase()}@kline_${interval}`);
    subscribeKlines = (symbol: string, interval: string) => exchangeStreams.openTopics.add(`${symbol.toLowerCase()}@kline_${interval}`);
    unsubscribe = (topics: string[]) => topics.forEach((topic) => exchangeStreams.openTopics.delete(topic));
  },
}));

const SYMBOL = 'BTCUSDT';
const LOOPBACK_HOST = '127.0.0.1';
const ANY_FREE_PORT = 0;
const WATCHDOG_TICK_MS = 15_000;
const MINUTE = { interval: '1m', close: '50001', openTime: Date.UTC(2026, 5, 30, 23, 59), closeTime: Date.UTC(2026, 6, 1) - 1 };
const MONTH = { interval: '1M', close: '51000', openTime: Date.UTC(2026, 5, 1), closeTime: Date.UTC(2026, 6, 1) - 1 };

type Candle = typeof MINUTE;

const exchangeClosesCandle = ({ interval, close, openTime, closeTime }: Candle): void => {
  if (!exchangeStreams.openTopics.has(`${SYMBOL.toLowerCase()}@kline_${interval}`)) return;
  for (const listener of exchangeStreams.messageListeners) {
    listener({
      e: 'kline',
      k: { s: SYMBOL, i: interval, t: openTime, T: closeTime, o: '50000', h: '52000', l: '49500', c: close, v: '1000', q: '50000000', n: 5000, V: '500', Q: '25000000', x: true },
    });
  }
};

const storedCloseOf = async ({ interval }: Candle): Promise<number[]> => {
  const rows = await getTestDatabase().select().from(klines).where(and(eq(klines.symbol, SYMBOL), eq(klines.interval, interval as '1m')));
  return rows.map((row) => parseFloat(row.close));
};

let service: WebSocketService;
let port: number;

beforeAll(async () => {
  await setupTestDatabase();
  const httpServer = createServer();
  service = initializeWebSocket(httpServer, ROOM_HANDLERS);
  await new Promise<void>((resolve) => httpServer.listen(ANY_FREE_PORT, LOOPBACK_HOST, resolve));
  port = (httpServer.address() as AddressInfo).port;
});

afterAll(async () => {
  await service.getIO().close();
  await teardownTestDatabase();
});

describe.each(['FUTURES', 'SPOT'] as const)('the minute and the month candles of one symbol on %s', (marketType) => {
  let clients: SocketIoTestClient[];
  const stream = marketType === 'SPOT' ? binanceKlineStreamService : binanceFuturesKlineStreamService;

  const targetOf = ({ interval }: Candle): KlineSubscribePayload => ({ symbol: SYMBOL, interval, marketType });

  const viewersOf = (candle: Candle): number =>
    service.getIO().sockets.adapter.rooms.get(ROOMS.klines(SYMBOL, candle.interval, marketType))?.size ?? 0;

  const openChart = async (candle: Candle): Promise<SocketIoTestClient> => {
    const chart = await connectSocketIoTestClient(port, `session=${(await createAuthenticatedUser()).session.id}`);
    clients.push(chart);
    chart.emit(CLIENT_TO_SERVER_EVENTS.subscribeKlines, targetOf(candle));
    await vi.waitFor(() => expect(viewersOf(candle)).toBe(1));
    return chart;
  };

  const closeChart = async (chart: SocketIoTestClient, candle: Candle): Promise<void> => {
    chart.emit(CLIENT_TO_SERVER_EVENTS.unsubscribeKlines, targetOf(candle));
    await vi.waitFor(() => expect(viewersOf(candle)).toBe(0));
  };

  const candlesOn = (chart: SocketIoTestClient): Array<[string, string]> =>
    chart.received
      .filter(({ event }) => event === SERVER_TO_CLIENT_EVENTS.klineUpdate)
      .map(({ payload }) => payload as KlineUpdatePayload)
      .map(({ interval, close }) => [interval, close]);

  const intervalsHeld = (): string[] => stream.getActiveSubscriptions().map(({ interval }) => interval).sort();

  beforeEach(async () => {
    await cleanupTables();
    exchangeStreams.openTopics.clear();
    exchangeStreams.messageListeners.clear();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
    clients = [];
    stream.start();
  });

  afterEach(async () => {
    for (const client of clients) client.drop();
    await vi.waitFor(() => expect(intervalsHeld()).toEqual([]));
    stream.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ['the minute chart opens first', [MINUTE, MONTH]],
    ['the month chart opens first', [MONTH, MINUTE]],
  ])('each reaches its own chart and is stored when %s', async (_order, [first, second]) => {
    const firstChart = await openChart(first!);
    const secondChart = await openChart(second!);

    exchangeClosesCandle(MINUTE);
    exchangeClosesCandle(MONTH);

    await vi.waitFor(() => expect(candlesOn(firstChart)).toEqual([[first!.interval, first!.close]]));
    await vi.waitFor(() => expect(candlesOn(secondChart)).toEqual([[second!.interval, second!.close]]));
    await vi.waitFor(async () => {
      expect(await storedCloseOf(MINUTE)).toEqual([parseFloat(MINUTE.close)]);
      expect(await storedCloseOf(MONTH)).toEqual([parseFloat(MONTH.close)]);
    });
    expect(intervalsHeld()).toEqual(['1M', '1m']);
  });

  it('the month chart gets its candles when it opens right after the minute chart closed', async () => {
    const minuteChart = await openChart(MINUTE);
    await closeChart(minuteChart, MINUTE);
    const monthChart = await openChart(MONTH);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    exchangeClosesCandle(MONTH);

    await vi.waitFor(() => expect(candlesOn(monthChart)).toEqual([[MONTH.interval, MONTH.close]]));
    expect([...exchangeStreams.openTopics]).toEqual([`${SYMBOL.toLowerCase()}@kline_1M`]);
  });
});

describe('the minute and the month candles of one symbol on Interactive Brokers', () => {
  afterEach(() => {
    ibKlineStreamService.stop();
    vi.restoreAllMocks();
  });

  it('asks for both and keeps the one that is still held', async () => {
    const openStreams = new Set<string>();
    vi.spyOn(IBKlineStream.prototype, 'subscribe').mockImplementation(async (symbol, interval) => { openStreams.add(`${symbol} ${interval}`); });
    vi.spyOn(IBKlineStream.prototype, 'unsubscribe').mockImplementation((symbol, interval) => { openStreams.delete(`${symbol} ${interval}`); });

    await ibKlineStreamService.subscribe('AAPL', '1m');
    await ibKlineStreamService.subscribe('AAPL', '1M');
    expect([...openStreams]).toEqual(['AAPL 1m', 'AAPL 1M']);

    ibKlineStreamService.unsubscribe('AAPL', '1m');
    expect([...openStreams]).toEqual(['AAPL 1M']);
    expect(ibKlineStreamService.hasSubscription('AAPL', '1m')).toBe(false);
  });
});
