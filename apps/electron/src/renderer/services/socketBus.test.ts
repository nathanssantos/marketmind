import { renderHook } from '@testing-library/react';
import type { KlineSubscribePayload, KlineUpdatePayload, MarketType } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKlineSubscription } from '../hooks/socket/useKlineSubscription';
import { socketBus } from './socketBus';

type Listener = (payload?: unknown) => void;

interface FakeSocket {
  connected: boolean;
  active: boolean;
  connect: ReturnType<typeof vi.fn>;
  on: (event: string, listener: Listener) => FakeSocket;
  emit: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  fire: (event: string, payload?: unknown) => void;
}

const { openedSockets, openFakeSocket } = vi.hoisted(() => {
  const openedSockets: FakeSocket[] = [];
  const openFakeSocket = (): FakeSocket => {
    const listeners = new Map<string, Listener[]>();
    const socket: FakeSocket = {
      connected: true,
      active: true,
      connect: vi.fn(),
      on: (event, listener) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
        return socket;
      },
      emit: vi.fn(),
      disconnect: vi.fn(),
      fire: (event, payload) => (listeners.get(event) ?? []).forEach((listener) => listener(payload)),
    };
    openedSockets.push(socket);
    return socket;
  };
  return { openedSockets, openFakeSocket };
});

vi.mock('socket.io-client', () => ({ io: openFakeSocket }));
vi.mock('../utils/e2eBridge', () => ({ exposeSocketForE2E: vi.fn() }));

const SYMBOL = 'BTCUSDT';
const INTERVAL = '1h';
const KLINE_OPEN_TIME = 1_700_000_000_000;
const KLINE_CLOSE_TIME = 1_700_003_599_999;
const SUBSCRIBE_KLINES = 'subscribe:klines';
const UNSUBSCRIBE_KLINES = 'unsubscribe:klines';
const KLINE_UPDATE = 'kline:update';

const liveSocket = (): FakeSocket => openedSockets[openedSockets.length - 1]!;

const klineOf = (marketType: MarketType, close: string): KlineUpdatePayload => ({
  symbol: SYMBOL,
  interval: INTERVAL,
  marketType,
  openTime: KLINE_OPEN_TIME,
  closeTime: KLINE_CLOSE_TIME,
  open: '50000',
  high: '50500',
  low: '49500',
  close,
  volume: '10',
  isClosed: false,
  quoteVolume: '0',
  takerBuyBaseVolume: '0',
  takerBuyQuoteVolume: '0',
  trades: 1,
  timestamp: KLINE_OPEN_TIME,
});

const roomOf = (marketType: MarketType): KlineSubscribePayload => ({ symbol: SYMBOL, interval: INTERVAL, marketType });

const emittedFor = (event: string): unknown[] =>
  liveSocket()
    .emit.mock.calls.filter(([emitted]) => emitted === event)
    .map(([, payload]) => payload);

describe('socketBus kline frame batching', () => {
  let stopListening: () => void;
  let delivered: Array<[MarketType | undefined, string]>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    delivered = [];
    stopListening = socketBus.on(KLINE_UPDATE, (kline) => delivered.push([kline.marketType, kline.close]));
  });

  afterEach(() => {
    stopListening();
    vi.useRealTimers();
  });

  it('delivers a spot and a futures kline of one symbol and interval that arrive in the same frame', () => {
    liveSocket().fire(KLINE_UPDATE, klineOf('FUTURES', '100'));
    liveSocket().fire(KLINE_UPDATE, klineOf('SPOT', '200'));
    vi.advanceTimersToNextFrame();

    expect(delivered).toEqual([
      ['FUTURES', '100'],
      ['SPOT', '200'],
    ]);
  });

  it('keeps only the latest kline of one market within a frame', () => {
    liveSocket().fire(KLINE_UPDATE, klineOf('FUTURES', '100'));
    liveSocket().fire(KLINE_UPDATE, klineOf('FUTURES', '101'));
    vi.advanceTimersToNextFrame();

    expect(delivered).toEqual([['FUTURES', '101']]);
  });
});

describe('kline room subscriptions per market', () => {
  it('subscribes each market of one symbol and interval on its own', () => {
    renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'FUTURES'));
    renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'SPOT'));

    expect(emittedFor(SUBSCRIBE_KLINES)).toEqual([roomOf('FUTURES'), roomOf('SPOT')]);
  });

  it('subscribes once for two consumers of the same market, symbol and interval', () => {
    renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'FUTURES'));
    renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'FUTURES'));

    expect(emittedFor(SUBSCRIBE_KLINES)).toEqual([roomOf('FUTURES')]);
  });

  it('unsubscribes the market whose last consumer left and keeps the other', () => {
    renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'FUTURES'));
    const spot = renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'SPOT'));

    spot.unmount();

    expect(emittedFor(UNSUBSCRIBE_KLINES)).toEqual([roomOf('SPOT')]);
  });

  it('subscribes again only the markets still watched when the socket reconnects', () => {
    const futures = renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'FUTURES'));
    renderHook(() => useKlineSubscription(SYMBOL, INTERVAL, 'SPOT'));
    futures.unmount();
    liveSocket().emit.mockClear();

    liveSocket().fire('connect');

    expect(emittedFor(SUBSCRIBE_KLINES)).toEqual([roomOf('SPOT')]);
  });
});

describe('a socket that the server refused or closed', () => {
  const RETRY_MS = 30_000;
  let stopListening: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    stopListening = socketBus.on(KLINE_UPDATE, () => undefined);
  });

  afterEach(() => {
    stopListening();
    vi.useRealTimers();
  });

  const endByTheServer = (event: 'disconnect' | 'connect_error'): void => {
    liveSocket().active = false;
    liveSocket().fire(event);
  };

  it.each(['disconnect', 'connect_error'] as const)('is tried again every 30 seconds after %s, with one attempt at a time', (event) => {
    endByTheServer(event);
    endByTheServer(event);

    vi.advanceTimersByTime(RETRY_MS - 1);
    expect(liveSocket().connect).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(liveSocket().connect).toHaveBeenCalledOnce();

    endByTheServer('connect_error');
    vi.advanceTimersByTime(RETRY_MS);
    expect(liveSocket().connect).toHaveBeenCalledTimes(2);
  });

  it('is left to the client while the client is reconnecting by itself', () => {
    liveSocket().fire('disconnect');
    liveSocket().fire('connect_error');
    vi.advanceTimersByTime(RETRY_MS * 2);

    expect(liveSocket().connect).not.toHaveBeenCalled();
  });

  it('is not tried again once it connected', () => {
    endByTheServer('disconnect');
    liveSocket().active = true;
    liveSocket().fire('connect');
    vi.advanceTimersByTime(RETRY_MS * 2);

    expect(liveSocket().connect).not.toHaveBeenCalled();
  });

  it('is not tried again once nobody needs it, and the next need opens a new socket', () => {
    endByTheServer('disconnect');
    const refused = liveSocket();
    stopListening();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(RETRY_MS * 2);
    expect(refused.connect).not.toHaveBeenCalled();

    stopListening = socketBus.on(KLINE_UPDATE, () => undefined);
    expect(liveSocket()).not.toBe(refused);
  });
});
