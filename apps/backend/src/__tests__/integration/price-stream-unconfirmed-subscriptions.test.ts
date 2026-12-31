import { positionMonitorService } from '../../services/position-monitor';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { MarketType } from '@marketmind/types';
import { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSideSocket } from 'ws';
import { tradeExecutions } from '../../db/schema';
import { BinancePriceStreamService } from '../../services/binance/binance-price-stream';
import { logger } from '../../logging/logger';
import { connectionOf } from '../helpers/price-stream-harness';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({ getActiveRooms: () => [], emitPriceUpdate: () => undefined, emitKlineUpdate: () => undefined }),
}));

type Answer = 'ACCEPT' | 'REFUSE' | 'REFUSE_WITHOUT_ERROR_OBJECT' | 'NOTHING';

interface Request {
  connection: string;
  method: 'SUBSCRIBE' | 'UNSUBSCRIBE';
  params: string[];
}

const LOOPBACK_HOST = '127.0.0.1';
const SYMBOL = 'BTCUSDT';
const OTHER_SYMBOL = 'ETHUSDT';
const PRICE = 50_000;
const TRADE_TIME = 1_780_000_000_000;
const FIRST_PAUSE_MS = 15_000;
const LONGEST_PAUSE_MS = 300_000;
const RECONCILE_INTERVAL_MS = 15_000;
const REFUSAL = { code: 2, msg: 'Invalid request' };
const SPOT = connectionOf('spot');
const topicOf = (symbol: string): string => `${symbol.toLowerCase()}@aggTrade`;
const subscribeTo = (...symbols: string[]): Request => ({ connection: SPOT, method: 'SUBSCRIBE', params: symbols.map(topicOf) });

const startExchange = async () => {
  const server = new WebSocketServer({ host: LOOPBACK_HOST, port: 0 });
  await once(server, 'listening');
  const url = `ws://${LOOPBACK_HOST}:${(server.address() as AddressInfo).port}`;
  const requests: Request[] = [];
  const sockets = new Map<string, ServerSideSocket>();
  const openTopics = new Set<string>();
  let answer: Answer = 'ACCEPT';
  let isHolding = false;
  let held: Array<() => void> = [];
  let answersReceived = 0;
  let connectionsRefused = 0;
  let isRefusingConnections = false;
  const clients = new Set<WebsocketClient>();

  server.on('connection', (socket, request) => {
    const connection = (request.url ?? '').slice(1);
    if (isRefusingConnections) {
      connectionsRefused += 1;
      socket.terminate();
      return;
    }
    sockets.set(connection, socket);
    socket.on('message', (raw) => {
      const { method, params, id } = JSON.parse(String(raw)) as Omit<Request, 'connection'> & { id: number };
      requests.push({ connection, method, params });
      const current = method === 'SUBSCRIBE' ? answer : 'ACCEPT';
      for (const topic of params) {
        if (method === 'UNSUBSCRIBE') openTopics.delete(`${connection} ${topic}`);
        else if (current === 'ACCEPT') openTopics.add(`${connection} ${topic}`);
      }
      if (current === 'NOTHING') return;
      const body = { ACCEPT: { result: null, id }, REFUSE: { error: REFUSAL, id }, REFUSE_WITHOUT_ERROR_OBJECT: { ...REFUSAL, id } }[current];
      const send = (): void => socket.send(JSON.stringify(body));
      if (isHolding) held.push(send);
      else send();
    });
  });

  vi.spyOn(WebsocketClient.prototype, 'getWsUrl').mockImplementation(async function (this: WebsocketClient, connection) {
    if (!clients.has(this)) {
      clients.add(this);
      this.on('response', () => { answersReceived += 1; });
      this.on('exception', (event) => { if ((event as { id?: number }).id !== undefined) answersReceived += 1; });
    }
    return `${url}/${connection}`;
  });

  return {
    requests,
    openTopics,
    answerWith: (next: Answer): void => { answer = next; },
    hold: (): void => { isHolding = true; },
    releaseHeld: (): number => {
      const count = held.length;
      isHolding = false;
      for (const send of held) send();
      held = [];
      return count;
    },
    answersReceived: () => answersReceived,
    connectionsRefused: () => connectionsRefused,
    refuseConnections: (isRefusing: boolean): void => { isRefusingConnections = isRefusing; },
    drop: (connection: string): void => sockets.get(connection)?.terminate(),
    tick: (symbol: string): void => {
      if (!openTopics.has(`${SPOT} ${topicOf(symbol)}`)) return;
      const trade = { e: 'aggTrade', E: TRADE_TIME, s: symbol, a: 1, p: String(PRICE), q: '1', f: 1, l: 1, T: TRADE_TIME, m: false };
      sockets.get(SPOT)?.send(JSON.stringify({ stream: topicOf(symbol), data: trade }));
    },
    stop: async (): Promise<void> => {
      for (const socket of server.clients) socket.terminate();
      server.close();
      await once(server, 'close');
    },
  };
};

describe('a price stream that the exchange does not confirm', () => {
  let exchange: Awaited<ReturnType<typeof startExchange>>;
  let stream: BinancePriceStreamService;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange = await startExchange();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    stream = new BinancePriceStreamService();
  });

  afterEach(async () => {
    stream.stop();
    await exchange.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const openPosition = async (symbol = SYMBOL, marketType: MarketType = 'SPOT') => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType });
    return createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol, marketType });
  };

  const closePosition = async ({ id }: { id: string }): Promise<void> => {
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, id));
  };

  const until = async (isTrue: () => boolean): Promise<void> => {
    while (!isTrue()) await new Promise((resolve) => setImmediate(resolve));
  };

  const exchangeToHaveReceived = (count: number): Promise<void> => until(() => exchange.requests.length >= count);
  const answersToHaveArrived = (count: number): Promise<void> => until(() => exchange.answersReceived() >= count);

  const startWith = async (answer: Answer): Promise<void> => {
    exchange.answerWith(answer);
    stream.start(positionMonitorService);
    await exchangeToHaveReceived(1);
    if (answer !== 'NOTHING') await answersToHaveArrived(1);
  };

  const reconcileAfter = async (milliseconds: number): Promise<void> => {
    vi.setSystemTime(Date.now() + milliseconds);
    await stream.reconcileSubscriptions();
  };

  const everythingSentToArrive = async (): Promise<void> => {
    const marker = exchange.requests.length;
    stream.subscribeSymbol(`MARKER${marker}`, 'SPOT');
    await until(() => exchange.requests.some(({ params }) => params.includes(topicOf(`MARKER${marker}`))));
  };

  const askedFor = (symbol: string): number => exchange.requests.filter(({ method, params }) => method === 'SUBSCRIBE' && params.includes(topicOf(symbol))).length;

  it.each(['REFUSE', 'REFUSE_WITHOUT_ERROR_OBJECT', 'NOTHING'] as const)('is asked for again and brings its ticks once accepted, after the answer %s', async (answer) => {
    await openPosition();
    const prices: number[] = [];
    stream.onPriceUpdate(({ price }) => prices.push(price));
    await startWith(answer);
    exchange.tick(SYMBOL);
    expect(exchange.openTopics.size).toBe(0);

    exchange.answerWith('ACCEPT');
    await reconcileAfter(FIRST_PAUSE_MS);
    await everythingSentToArrive();
    exchange.tick(SYMBOL);

    expect(askedFor(SYMBOL)).toBe(2);
    await until(() => prices.length > 0);
    expect(prices).toEqual([PRICE]);
  });

  it('is asked for with a pause that doubles up to five minutes, in one message for all symbols', async () => {
    await openPosition();
    await openPosition(OTHER_SYMBOL);
    await startWith('REFUSE');
    const startedAt = Date.now();
    const askedAt: number[] = [];
    let requestsSeen = exchange.requests.length;
    let answersSeen = exchange.answersReceived();

    while (Date.now() - startedAt < LONGEST_PAUSE_MS * 4) {
      const asked = vi.spyOn(WebsocketClient.prototype, 'subscribe');
      await reconcileAfter(RECONCILE_INTERVAL_MS);
      const messages = asked.mock.calls.length;
      asked.mockRestore();
      if (messages === 0) continue;
      askedAt.push(Date.now() - startedAt);
      requestsSeen += messages;
      answersSeen += messages;
      await exchangeToHaveReceived(requestsSeen);
      await answersToHaveArrived(answersSeen);
    }

    expect(askedAt).toEqual([15_000, 45_000, 105_000, 225_000, 465_000, 765_000, 1_065_000]);
    expect(exchange.requests).toHaveLength(1 + askedAt.length);
    expect(exchange.requests.every(({ params }) => params.length === 2)).toBe(true);
  });

  it('is reported with its symbol each time it is asked for again', async () => {
    await openPosition();
    const warnings = vi.spyOn(logger, 'warn');
    await startWith('REFUSE');

    await reconcileAfter(FIRST_PAUSE_MS);

    expect(warnings.mock.calls.filter(([, message]) => String(message).startsWith('Price stream not confirmed'))).toEqual([
      [{ symbol: SYMBOL, marketType: 'SPOT', requestCount: 1, refusal: REFUSAL }, expect.any(String)],
    ]);
  });

  it('is not asked for again once accepted', async () => {
    await openPosition();
    await startWith('ACCEPT');

    await reconcileAfter(LONGEST_PAUSE_MS);
    await reconcileAfter(LONGEST_PAUSE_MS);
    await everythingSentToArrive();

    expect(askedFor(SYMBOL)).toBe(1);
  });

  it('is not asked for again once nobody wants it, even if its refusal arrives later', async () => {
    const position = await openPosition();
    exchange.hold();
    exchange.answerWith('REFUSE');
    stream.start(positionMonitorService);
    await exchangeToHaveReceived(1);

    await closePosition(position);
    await stream.reconcileSubscriptions();
    await exchangeToHaveReceived(2);
    await answersToHaveArrived(exchange.releaseHeld());
    await reconcileAfter(LONGEST_PAUSE_MS);
    await everythingSentToArrive();

    expect(askedFor(SYMBOL)).toBe(1);
    expect(stream.getSubscribedSymbols()).not.toContain(SYMBOL.toLowerCase());
  });

  it.each(['REFUSE', 'NOTHING'] as const)('follows the last request, answered with %s, when an earlier one is accepted late', async (lastAnswer) => {
    const first = await openPosition();
    exchange.hold();
    stream.start(positionMonitorService);
    await exchangeToHaveReceived(1);
    await closePosition(first);
    await stream.reconcileSubscriptions();
    await exchangeToHaveReceived(2);
    exchange.answerWith(lastAnswer);
    await openPosition();
    await stream.reconcileSubscriptions();
    await exchangeToHaveReceived(3);

    await answersToHaveArrived(exchange.releaseHeld());
    await reconcileAfter(FIRST_PAUSE_MS);
    await everythingSentToArrive();

    expect(askedFor(SYMBOL)).toBe(3);
  });

  it('is asked for again when the request the SDK repeats on a reconnect is refused', async () => {
    await openPosition();
    await startWith('ACCEPT');
    exchange.answerWith('REFUSE');
    exchange.drop(SPOT);
    await exchangeToHaveReceived(2);
    await answersToHaveArrived(2);
    exchange.answerWith('ACCEPT');

    await reconcileAfter(FIRST_PAUSE_MS);
    await exchangeToHaveReceived(3);

    expect(exchange.requests).toEqual([subscribeTo(SYMBOL), subscribeTo(SYMBOL), subscribeTo(SYMBOL)]);
  });

  it('is left to the SDK while the connection itself is refused', async () => {
    await openPosition();
    exchange.refuseConnections(true);
    stream.start(positionMonitorService);
    await until(() => exchange.connectionsRefused() > 0);
    await reconcileAfter(LONGEST_PAUSE_MS);

    exchange.refuseConnections(false);
    await exchangeToHaveReceived(1);

    expect(exchange.requests).toEqual([subscribeTo(SYMBOL)]);
  });
});
