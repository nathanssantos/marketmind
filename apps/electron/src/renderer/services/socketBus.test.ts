import { renderHook } from '@testing-library/react';
import type { KlineSubscribePayload, KlineUpdatePayload, MarketType } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKlineSubscription } from '../hooks/socket/useKlineSubscription';
import { socketBus } from './socketBus';

type Listener = (payload?: unknown) => void;

interface FakeSocket {
  connected: boolean;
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
