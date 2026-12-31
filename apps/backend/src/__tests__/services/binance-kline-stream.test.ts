import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BinanceKlineStreamService, BinanceFuturesKlineStreamService, type KlineUpdate } from '../../services/binance/binance-kline-stream';
import { logger } from '../../logging/logger';

const mockOn = vi.fn();
const mockCloseAll = vi.fn();
const mockSubscribeSpotKline = vi.fn();
const mockSubscribeKlines = vi.fn();
const mockUnsubscribe = vi.fn();

vi.mock('binance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('binance')>();
  return {
    ...actual,
    WebsocketClient: class MockWebsocketClient {
      on = mockOn;
      closeAll = mockCloseAll;
      subscribeSpotKline = mockSubscribeSpotKline;
      subscribeKlines = mockSubscribeKlines;
      unsubscribe = mockUnsubscribe;
    },
  };
});

vi.mock('../../logging/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    trace: vi.fn(),
  },
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitKlineUpdate: vi.fn(),
  })),
}));

const { onReconnectMock } = vi.hoisted(() => ({ onReconnectMock: vi.fn() }));

vi.mock('../../services/klines/kline-stream-persistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/klines/kline-stream-persistence')>();
  class ReconnectionGuardStub {
    onReconnect = onReconnectMock;
    shouldPersistKline(): boolean {
      return true;
    }
  }
  return { ...actual, ReconnectionGuard: ReconnectionGuardStub, persistKline: vi.fn().mockResolvedValue(undefined) };
});

vi.mock('../../db', () => ({
  db: {
    query: {
      klines: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    },
    insert: vi.fn(() => ({
      values: vi.fn(() => Promise.resolve()),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => Promise.resolve()),
      })),
    })),
  },
}));

describe('BinanceKlineStreamService', () => {
  let service: BinanceKlineStreamService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new BinanceKlineStreamService();
  });

  describe('start', () => {
    it('should initialize WebSocket client', () => {
      service.start();

      expect(mockOn).toHaveBeenCalledWith('message', expect.any(Function));
      expect(mockOn).toHaveBeenCalledWith('error', expect.any(Function));
      expect(mockOn).toHaveBeenCalledWith('reconnected', expect.any(Function));
    });

    it('should not reinitialize if already running', () => {
      service.start();
      service.start();

      expect(mockOn).toHaveBeenCalledTimes(3);
    });
  });

  describe('stop', () => {
    it('should close WebSocket and clear subscriptions', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.stop();

      expect(mockCloseAll).toHaveBeenCalledWith(true);
      expect(service.getActiveSubscriptions()).toEqual([]);
    });

    it('should handle stop when not started', () => {
      expect(() => service.stop()).not.toThrow();
    });
  });

  describe('subscribe', () => {
    it('should subscribe to kline stream', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');

      expect(mockSubscribeSpotKline).toHaveBeenCalledWith('BTCUSDT', '1h');
    });

    it('should increment client count for existing subscription', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.subscribe('BTCUSDT', '1h');

      const subs = service.getActiveSubscriptions();
      expect(subs).toHaveLength(1);
      expect(subs[0]!.clients).toBe(2);
    });

    it('should not subscribe if client not initialized', () => {
      service.subscribe('BTCUSDT', '1h');

      expect(mockSubscribeSpotKline).not.toHaveBeenCalled();
    });

    it('should handle multiple different subscriptions', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.subscribe('ETHUSDT', '4h');

      const subs = service.getActiveSubscriptions();
      expect(subs).toHaveLength(2);
    });
  });

  describe('unsubscribe', () => {
    it('should decrement client count', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.subscribe('BTCUSDT', '1h');
      service.unsubscribe('BTCUSDT', '1h');

      const subs = service.getActiveSubscriptions();
      expect(subs).toHaveLength(1);
      expect(subs[0]!.clients).toBe(1);
    });

    it('should remove subscription when count reaches zero', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.unsubscribe('BTCUSDT', '1h');

      expect(service.getActiveSubscriptions()).toHaveLength(0);
    });

    it('should handle unsubscribe for non-existent subscription', () => {
      service.start();
      expect(() => service.unsubscribe('BTCUSDT', '1h')).not.toThrow();
    });
  });

  describe('getActiveSubscriptions', () => {
    it('should return empty array when no subscriptions', () => {
      service.start();
      expect(service.getActiveSubscriptions()).toEqual([]);
    });

    it('should return list of active subscriptions', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.subscribe('ETHUSDT', '4h');

      const subs = service.getActiveSubscriptions();
      expect(subs).toHaveLength(2);
      expect(subs).toContainEqual({ symbol: 'BTCUSDT', interval: '1h', clients: 1 });
      expect(subs).toContainEqual({ symbol: 'ETHUSDT', interval: '4h', clients: 1 });
    });
  });

  describe('message handling', () => {
    it('should handle valid kline message', () => {
      service.start();

      const messageHandler = mockOn.mock.calls.find((c) => c[0] === 'message')?.[1];
      expect(messageHandler).toBeDefined();

      const klineMessage = {
        e: 'kline',
        k: {
          s: 'BTCUSDT',
          i: '1h',
          t: 1700000000000,
          T: 1700003599999,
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
      };

      expect(() => messageHandler(klineMessage)).not.toThrow();
    });

    it('should ignore non-object messages', () => {
      service.start();

      const messageHandler = mockOn.mock.calls.find((c) => c[0] === 'message')?.[1];
      expect(() => messageHandler('string message')).not.toThrow();
      expect(() => messageHandler(null)).not.toThrow();
    });

    it('should ignore non-kline messages', () => {
      service.start();

      const messageHandler = mockOn.mock.calls.find((c) => c[0] === 'message')?.[1];
      expect(() => messageHandler({ e: 'trade' })).not.toThrow();
    });
  });

  describe('stream health watchdog', () => {
    it('marks subscription degraded and emits stream:health after 60s silence', async () => {
      vi.useFakeTimers();
      const emitStreamHealth = vi.fn();
      const { getWebSocketService } = await import('../../services/websocket');
      (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({
        emitKlineUpdate: vi.fn(),
        emitStreamHealth,
      });

      service.start();
      service.subscribe('BTCUSDT', '1m');

      vi.advanceTimersByTime(61_000);
      vi.advanceTimersByTime(15_000);

      expect(emitStreamHealth).toHaveBeenCalledWith(expect.objectContaining({
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'SPOT',
        status: 'degraded',
      }));
      expect(mockCloseAll).toHaveBeenCalled();

      vi.useRealTimers();
    });

    it('emits healthy when a degraded subscription sees a fresh lastMessageAt', async () => {
      vi.useFakeTimers();
      const emitStreamHealth = vi.fn();
      const { getWebSocketService } = await import('../../services/websocket');
      (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({
        emitKlineUpdate: vi.fn(),
        emitStreamHealth,
      });

      service.start();
      service.subscribe('BTCUSDT', '1m');

      const subsMap = (service as unknown as { subscriptions: Map<string, { lastMessageAt: number; healthStatus: string }> }).subscriptions;
      const sub = subsMap.get('btcusdt_1m')!;
      sub.healthStatus = 'degraded';
      sub.lastMessageAt = Date.now();

      vi.advanceTimersByTime(15_000);

      const healthyCalls = emitStreamHealth.mock.calls.filter(c => c[0].status === 'healthy');
      expect(healthyCalls.length).toBeGreaterThan(0);

      vi.useRealTimers();
    });

    it('stops the watchdog on stop()', async () => {
      vi.useFakeTimers();
      const emitStreamHealth = vi.fn();
      const { getWebSocketService } = await import('../../services/websocket');
      (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({
        emitKlineUpdate: vi.fn(),
        emitStreamHealth,
      });

      service.start();
      service.subscribe('BTCUSDT', '1m');
      service.stop();

      vi.advanceTimersByTime(120_000);
      expect(emitStreamHealth).not.toHaveBeenCalled();

      vi.useRealTimers();
    });
  });
});

describe('BinanceFuturesKlineStreamService', () => {
  let service: BinanceFuturesKlineStreamService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new BinanceFuturesKlineStreamService();
  });

  describe('start', () => {
    it('should initialize WebSocket client', () => {
      service.start();

      expect(mockOn).toHaveBeenCalledWith('message', expect.any(Function));
      expect(mockOn).toHaveBeenCalledWith('error', expect.any(Function));
      expect(mockOn).toHaveBeenCalledWith('reconnected', expect.any(Function));
    });

    it('should not reinitialize if already running', () => {
      service.start();
      service.start();

      expect(mockOn).toHaveBeenCalledTimes(3);
    });
  });

  describe('stop', () => {
    it('should close WebSocket and clear subscriptions', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.stop();

      expect(mockCloseAll).toHaveBeenCalledWith(true);
      expect(service.getActiveSubscriptions()).toEqual([]);
    });
  });

  describe('subscribe', () => {
    it('should auto-start and subscribe to futures kline stream', () => {
      service.subscribe('BTCUSDT', '1h');

      expect(mockSubscribeKlines).toHaveBeenCalledWith('BTCUSDT', '1h', 'usdm');
    });

    it('should increment client count for existing subscription', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.subscribe('BTCUSDT', '1h');

      const subs = service.getActiveSubscriptions();
      expect(subs).toHaveLength(1);
      expect(subs[0]!.clients).toBe(2);
    });
  });

  describe('unsubscribe', () => {
    it('should decrement client count', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.subscribe('BTCUSDT', '1h');
      service.unsubscribe('BTCUSDT', '1h');

      const subs = service.getActiveSubscriptions();
      expect(subs).toHaveLength(1);
      expect(subs[0]!.clients).toBe(1);
    });

    it('should remove subscription when count reaches zero', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.unsubscribe('BTCUSDT', '1h');

      expect(service.getActiveSubscriptions()).toHaveLength(0);
    });
  });

  describe('getActiveSubscriptions', () => {
    it('should return list of active subscriptions', () => {
      service.start();
      service.subscribe('BTCUSDT', '1h');
      service.subscribe('ETHUSDT', '4h');

      const subs = service.getActiveSubscriptions();
      expect(subs).toHaveLength(2);
    });
  });

  describe('message handling', () => {
    it('should handle valid futures kline message', () => {
      service.start();

      const messageHandler = mockOn.mock.calls.find((c) => c[0] === 'message')?.[1];
      expect(messageHandler).toBeDefined();

      const klineMessage = {
        e: 'kline',
        k: {
          s: 'BTCUSDT',
          i: '1h',
          t: 1700000000000,
          T: 1700003599999,
          o: '50000',
          h: '50500',
          l: '49500',
          c: '50200',
          v: '1000',
          q: '50000000',
          n: 5000,
          V: '500',
          Q: '25000000',
          x: true,
        },
      };

      expect(() => messageHandler(klineMessage)).not.toThrow();
    });
  });

  describe('stream health watchdog', () => {
    it('marks futures subscription degraded and forces reconnect after silence', async () => {
      vi.useFakeTimers();
      const emitStreamHealth = vi.fn();
      const { getWebSocketService } = await import('../../services/websocket');
      (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({
        emitKlineUpdate: vi.fn(),
        emitStreamHealth,
      });

      service.start();
      service.subscribe('BTCUSDT', '1m');

      vi.advanceTimersByTime(61_000);
      vi.advanceTimersByTime(15_000);

      expect(emitStreamHealth).toHaveBeenCalledWith(expect.objectContaining({
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'degraded',
      }));
      expect(mockCloseAll).toHaveBeenCalled();

      vi.useRealTimers();
    });

    it('keeps forcing reconnects with a growing cooldown while the stream stays silent', async () => {
      vi.useFakeTimers();
      const { getWebSocketService } = await import('../../services/websocket');
      (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({ emitKlineUpdate: vi.fn(), emitStreamHealth: vi.fn() });

      service.start();
      service.subscribe('BTCUSDT', '1m');

      vi.advanceTimersByTime(76_000);
      expect(mockCloseAll).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(3 * 60_000);
      expect(mockCloseAll).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(75_000);
      expect(mockCloseAll).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(7 * 60_000);
      expect(mockCloseAll).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(75_000);
      expect(mockCloseAll).toHaveBeenCalledTimes(3);

      vi.useRealTimers();
    });

    it('runs the post-reconnect gap check after a forced reconnect', async () => {
      vi.useFakeTimers();
      const { getWebSocketService } = await import('../../services/websocket');
      (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({ emitKlineUpdate: vi.fn(), emitStreamHealth: vi.fn() });
      service.start();
      service.subscribe('BTCUSDT', '1m');
      vi.advanceTimersByTime(76_000);

      expect(mockCloseAll).toHaveBeenCalledTimes(1);
      expect(onReconnectMock).toHaveBeenCalledWith('FUTURES');

      vi.useRealTimers();
    });

    it('new subscription inherits degraded state when market is currently degraded', async () => {
      const emitStreamHealth = vi.fn();
      const { getWebSocketService } = await import('../../services/websocket');
      (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({
        emitKlineUpdate: vi.fn(),
        emitStreamHealth,
      });

      service.start();
      service.subscribe('BTCUSDT', '1m');

      const subsMap = (service as unknown as { subscriptions: Map<string, { healthStatus: string }> }).subscriptions;
      const btcSub = subsMap.get('btcusdt_1m');
      expect(btcSub).toBeDefined();
      btcSub!.healthStatus = 'degraded';

      emitStreamHealth.mockClear();

      service.subscribe('ETHUSDT', '1m');

      const ethDegradedEmit = emitStreamHealth.mock.calls.find(
        (c) => c[0].symbol === 'ETHUSDT' && c[0].status === 'degraded',
      );
      expect(ethDegradedEmit).toBeDefined();

      const ethSub = subsMap.get('ethusdt_1m');
      expect(ethSub?.healthStatus).toBe('degraded');
    });

    it('new subscription starts healthy when no existing subs are degraded', () => {
      const emitStreamHealth = vi.fn();
      service.start();
      service.subscribe('BTCUSDT', '1m');
      service.subscribe('ETHUSDT', '1m');

      const subsMap = (service as unknown as { subscriptions: Map<string, { healthStatus: string }> }).subscriptions;
      expect(subsMap.get('btcusdt_1m')?.healthStatus).toBe('healthy');
      expect(subsMap.get('ethusdt_1m')?.healthStatus).toBe('healthy');
      expect(emitStreamHealth).not.toHaveBeenCalled();
    });

    describe('across a reconnect', () => {
      const WATCHDOG_TICK_MS = 15_000;
      const SILENCE_UNTIL_FORCED_RECONNECT_MS = 76_000;
      const SILENCE_UNTIL_DEGRADED_INSIDE_COOLDOWN_MS = 75_000;
      const SILENCE_PAST_BASE_COOLDOWN_MS = 135_000;
      const SILENCE_INSIDE_DOUBLED_COOLDOWN_MS = 120_000;
      const ETH_KLINE_BEFORE_RECONNECT_AT_MS = 45_000;
      const FRESH_SILENCE_WINDOW_STILL_OPEN_MS = 60_000;
      const KLINE_OPEN_TIME = 1_700_000_000_000;
      const KLINE_CLOSE_TIME = 1_700_003_599_999;
      const BTC = 'BTCUSDT';
      const ETH = 'ETHUSDT';
      const INTERVAL = '1h';

      type Listener = (payload: unknown) => void;
      type HealthEvent = [symbol: string, status: string];

      const emitStreamHealth = vi.fn();
      const emitKlineUpdate = vi.fn();

      const latestListener = (event: string): Listener => {
        const registrations = mockOn.mock.calls.filter((call) => call[0] === event);
        return registrations[registrations.length - 1]![1] as Listener;
      };

      const deliverKline = (symbol: string): void => {
        latestListener('message')({
          e: 'kline',
          k: {
            s: symbol,
            i: INTERVAL,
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

      const healthEvents = (): HealthEvent[] =>
        emitStreamHealth.mock.calls.map((call) => {
          const payload = call[0] as { symbol: string; status: string };
          return [payload.symbol, payload.status];
        });

      const healthEventsFor = (symbol: string): HealthEvent[] =>
        healthEvents().filter(([eventSymbol]) => eventSymbol === symbol);

      const reachDegradedInsideCooldown = (): void => {
        vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS);
        deliverKline(BTC);
        vi.advanceTimersByTime(SILENCE_UNTIL_DEGRADED_INSIDE_COOLDOWN_MS);
      };

      const forceReconnectWhileEthIsHealthy = (): void => {
        service.subscribe(ETH, INTERVAL);
        vi.advanceTimersByTime(ETH_KLINE_BEFORE_RECONNECT_AT_MS);
        deliverKline(ETH);
        vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS - ETH_KLINE_BEFORE_RECONNECT_AT_MS);
      };

      beforeEach(async () => {
        vi.useFakeTimers();
        const { getWebSocketService } = await import('../../services/websocket');
        (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({ emitKlineUpdate, emitStreamHealth });
        service.start();
        service.subscribe(BTC, INTERVAL);
      });

      afterEach(() => {
        service.stop();
        vi.useRealTimers();
      });

      it('reports healthy when klines resume after a forced reconnect', () => {
        vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS);
        expect(mockCloseAll).toHaveBeenCalledTimes(1);
        expect(healthEvents()).toEqual([[BTC, 'degraded']]);

        deliverKline(BTC);

        expect(emitKlineUpdate).toHaveBeenCalledTimes(1);
        expect(healthEvents()).toEqual([[BTC, 'degraded'], [BTC, 'healthy']]);
      });

      it('keeps the room on a single degraded while the stream stays silent after a forced reconnect', () => {
        vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS);
        vi.advanceTimersByTime(SILENCE_INSIDE_DOUBLED_COOLDOWN_MS);

        expect(mockCloseAll).toHaveBeenCalledTimes(1);
        expect(healthEvents()).toEqual([[BTC, 'degraded']]);
      });

      it('resets the reconnect cooldown once the stream recovers', () => {
        vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS);
        expect(mockCloseAll).toHaveBeenCalledTimes(1);

        deliverKline(BTC);
        vi.advanceTimersByTime(SILENCE_PAST_BASE_COOLDOWN_MS);

        expect(mockCloseAll).toHaveBeenCalledTimes(2);
      });

      it('reports healthy when klines resume after the SDK reconnects by itself', () => {
        reachDegradedInsideCooldown();
        expect(mockCloseAll).toHaveBeenCalledTimes(1);
        expect(healthEvents().pop()).toEqual([BTC, 'degraded']);
        emitStreamHealth.mockClear();

        latestListener('reconnected')({});
        deliverKline(BTC);

        expect(healthEvents()).toEqual([[BTC, 'healthy']]);
      });

      it('waits for a kline before reporting healthy after the SDK reconnects by itself', () => {
        reachDegradedInsideCooldown();
        emitStreamHealth.mockClear();

        latestListener('reconnected')({});
        vi.advanceTimersByTime(WATCHDOG_TICK_MS);
        expect(healthEvents()).toEqual([]);

        deliverKline(BTC);
        expect(healthEvents()).toEqual([[BTC, 'healthy']]);
      });

      it('gives the SDK reconnect a full silence window before forcing another reconnect', () => {
        reachDegradedInsideCooldown();
        expect(mockCloseAll).toHaveBeenCalledTimes(1);

        latestListener('reconnected')({});
        vi.advanceTimersByTime(FRESH_SILENCE_WINDOW_STILL_OPEN_MS);
        expect(mockCloseAll).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(WATCHDOG_TICK_MS);
        expect(mockCloseAll).toHaveBeenCalledTimes(2);
      });

      it('re-creates a healthy subscription without announcing it degraded when another one forces the reconnect', () => {
        forceReconnectWhileEthIsHealthy();
        expect(mockCloseAll).toHaveBeenCalledTimes(1);
        expect(healthEvents()).toEqual([[BTC, 'degraded']]);

        deliverKline(ETH);
        deliverKline(BTC);

        expect(healthEvents()).toEqual([[BTC, 'degraded'], [BTC, 'healthy']]);
      });

      it('gives a subscription that was healthy at the reconnect a fresh silence window', () => {
        forceReconnectWhileEthIsHealthy();

        vi.advanceTimersByTime(FRESH_SILENCE_WINDOW_STILL_OPEN_MS);
        expect(healthEventsFor(ETH)).toEqual([]);

        vi.advanceTimersByTime(WATCHDOG_TICK_MS);
        expect(healthEventsFor(ETH)).toEqual([[ETH, 'degraded']]);
      });

      it('still runs the post-reconnect gap check when a degraded subscription cannot be re-created', () => {
        mockSubscribeKlines.mockImplementationOnce(() => {
          throw new Error('subscribe rejected');
        });

        vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS);

        expect(mockCloseAll).toHaveBeenCalledTimes(1);
        expect(onReconnectMock).toHaveBeenCalledWith('FUTURES');
      });
    });
  });
});

describe('kline streams nobody holds', () => {
  const WATCHDOG_TICK_MS = 15_000;
  const JUST_BEFORE_THE_FORCING_TICK_MS = 70_000;
  const UNTIL_THE_FORCING_TICK_MS = 6_000;
  const UNTIL_THE_SECOND_FORCED_RECONNECT_MS = 255_000;
  const KLINE_OPEN_TIME = 1_700_000_000_000;
  const KLINE_CLOSE_TIME = 1_700_003_599_999;
  const BTC = 'BTCUSDT';
  const ETH = 'ETHUSDT';
  const ONE_HOUR = '1h';
  const FOUR_HOURS = '4h';
  const BTC_ONE_HOUR_TOPIC = 'btcusdt@kline_1h';
  const ETH_ONE_HOUR_TOPIC = 'ethusdt@kline_1h';
  const BTC_FOUR_HOURS_TOPIC = 'btcusdt@kline_4h';
  const FUTURES_KLINE_CONNECTION = 'usdmMarket';
  const SPOT_KLINE_CONNECTION = 'main';

  type Listener = (payload: unknown) => void;

  const emitKlineUpdate = vi.fn();
  const emitStreamHealth = vi.fn();

  let futures: BinanceFuturesKlineStreamService;
  let spot: BinanceKlineStreamService;

  const futuresSubscribeCallsFor = (symbol: string): number =>
    mockSubscribeKlines.mock.calls.filter((call) => call[0] === symbol).length;

  const deliverFuturesKline = (symbol: string): void => {
    const registrations = mockOn.mock.calls.filter((call) => call[0] === 'message');
    const futuresListener = registrations[0]![1] as Listener;
    futuresListener({
      e: 'kline',
      k: {
        s: symbol,
        i: ONE_HOUR,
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

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    const { getWebSocketService } = await import('../../services/websocket');
    (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({ emitKlineUpdate, emitStreamHealth });
    futures = new BinanceFuturesKlineStreamService();
    spot = new BinanceKlineStreamService();
    futures.start();
    spot.start();
  });

  afterEach(() => {
    futures.stop();
    spot.stop();
    vi.useRealTimers();
  });

  it('unsubscribes on the exchange a stream nobody holds any more', () => {
    futures.subscribe(BTC, ONE_HOUR);
    futures.unsubscribe(BTC, ONE_HOUR);

    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe).toHaveBeenCalledWith([BTC_ONE_HOUR_TOPIC], FUTURES_KLINE_CONNECTION);
  });

  it('keeps a stream on the exchange until its last holder releases it', () => {
    futures.subscribe(BTC, ONE_HOUR);
    futures.subscribe(BTC, ONE_HOUR);

    futures.unsubscribe(BTC, ONE_HOUR);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);
    expect(mockUnsubscribe).not.toHaveBeenCalled();

    futures.unsubscribe(BTC, ONE_HOUR);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it('sends nothing to the exchange for a stream released and taken again before the next tick', () => {
    futures.subscribe(BTC, ONE_HOUR);
    futures.unsubscribe(BTC, ONE_HOUR);
    futures.subscribe(BTC, ONE_HOUR);

    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(mockUnsubscribe).not.toHaveBeenCalled();
    expect(futuresSubscribeCallsFor(BTC)).toBe(1);
    expect(futures.getActiveSubscriptions()).toEqual([{ symbol: BTC, interval: ONE_HOUR, clients: 1 }]);
  });

  it('subscribes again on the exchange a stream taken after its unsubscribe went out', () => {
    futures.subscribe(BTC, ONE_HOUR);
    futures.unsubscribe(BTC, ONE_HOUR);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);

    futures.subscribe(BTC, ONE_HOUR);

    expect(futuresSubscribeCallsFor(BTC)).toBe(2);
  });

  it('unsubscribes every stream released since the last tick in one request', () => {
    futures.subscribe(BTC, ONE_HOUR);
    futures.subscribe(ETH, ONE_HOUR);
    futures.subscribe(BTC, FOUR_HOURS);
    futures.unsubscribe(BTC, ONE_HOUR);
    futures.unsubscribe(ETH, ONE_HOUR);
    futures.unsubscribe(BTC, FOUR_HOURS);

    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe).toHaveBeenCalledWith(
      [BTC_ONE_HOUR_TOPIC, ETH_ONE_HOUR_TOPIC, BTC_FOUR_HOURS_TOPIC],
      FUTURES_KLINE_CONNECTION,
    );
  });

  it('unsubscribes a spot stream on the spot connection and leaves the futures stream of the same symbol and interval', () => {
    spot.subscribe(BTC, ONE_HOUR);
    futures.subscribe(BTC, ONE_HOUR);
    spot.unsubscribe(BTC, ONE_HOUR);

    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe).toHaveBeenCalledWith([BTC_ONE_HOUR_TOPIC], SPOT_KLINE_CONNECTION);
    expect(futures.getActiveSubscriptions()).toEqual([{ symbol: BTC, interval: ONE_HOUR, clients: 1 }]);
  });

  it('unsubscribes a released stream before a forced reconnect replaces the connection and does not subscribe it again', () => {
    futures.subscribe(ETH, ONE_HOUR);
    futures.subscribe(BTC, ONE_HOUR);
    vi.advanceTimersByTime(JUST_BEFORE_THE_FORCING_TICK_MS);
    futures.unsubscribe(BTC, ONE_HOUR);

    vi.advanceTimersByTime(UNTIL_THE_FORCING_TICK_MS);

    expect(mockCloseAll).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe.mock.invocationCallOrder[0]).toBeLessThan(mockCloseAll.mock.invocationCallOrder[0]!);
    expect([futuresSubscribeCallsFor(ETH), futuresSubscribeCallsFor(BTC)]).toEqual([2, 1]);
    expect(futures.getActiveSubscriptions()).toEqual([{ symbol: ETH, interval: ONE_HOUR, clients: 1 }]);
  });

  it('still runs the health check of the tick when the exchange unsubscribe throws', () => {
    mockUnsubscribe.mockImplementationOnce(() => {
      throw new Error('unsubscribe rejected');
    });
    futures.subscribe(ETH, ONE_HOUR);
    futures.subscribe(BTC, ONE_HOUR);
    vi.advanceTimersByTime(JUST_BEFORE_THE_FORCING_TICK_MS);
    futures.unsubscribe(BTC, ONE_HOUR);

    vi.advanceTimersByTime(UNTIL_THE_FORCING_TICK_MS);

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockCloseAll).toHaveBeenCalledTimes(1);
  });

  it('does not restore a degraded stream that was released before the next forced reconnect', () => {
    futures.subscribe(ETH, ONE_HOUR);
    futures.subscribe(BTC, ONE_HOUR);
    vi.advanceTimersByTime(JUST_BEFORE_THE_FORCING_TICK_MS + UNTIL_THE_FORCING_TICK_MS);
    expect(mockCloseAll).toHaveBeenCalledTimes(1);
    futures.unsubscribe(BTC, ONE_HOUR);
    emitStreamHealth.mockClear();

    vi.advanceTimersByTime(UNTIL_THE_SECOND_FORCED_RECONNECT_MS);

    expect(mockCloseAll).toHaveBeenCalledTimes(2);
    expect([futuresSubscribeCallsFor(ETH), futuresSubscribeCallsFor(BTC)]).toEqual([3, 2]);
    expect(futures.getActiveSubscriptions()).toEqual([{ symbol: ETH, interval: ONE_HOUR, clients: 1 }]);
    expect(emitStreamHealth).not.toHaveBeenCalled();
  });

  it('forgets the released streams of a service that stops', () => {
    futures.subscribe(BTC, ONE_HOUR);
    futures.unsubscribe(BTC, ONE_HOUR);
    futures.stop();
    futures.start();

    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it('keeps emitting the klines of a released stream until its unsubscribe goes out', () => {
    futures.subscribe(BTC, ONE_HOUR);
    futures.unsubscribe(BTC, ONE_HOUR);

    deliverFuturesKline(BTC);

    expect(emitKlineUpdate).toHaveBeenCalledTimes(1);
    expect(futures.getActiveSubscriptions()).toEqual([]);
  });
});

describe('kline stream watchdog across a suspended process', () => {
  const WATCHDOG_TICK_MS = 15_000;
  const SUSPENDED_FOR_MS = 900_000;
  const STILL_INSIDE_THE_THRESHOLD_MS = 60_000;
  const SILENCE_UNTIL_FORCED_RECONNECT_MS = 76_000;
  const SILENCE_SHORT_OF_THE_THRESHOLD_MS = 45_000;
  const LATE_BY_LESS_THAN_ONE_TICK_MS = 14_000;
  const KLINE_OPEN_TIME = 1_700_000_000_000;
  const KLINE_CLOSE_TIME = 1_700_003_599_999;
  const BTC = 'BTCUSDT';
  const ONE_HOUR = '1h';

  type Listener = (payload: unknown) => void;
  type KlineStream = BinanceFuturesKlineStreamService | BinanceKlineStreamService;
  type HealthEvent = [marketType: string, status: string];

  const emitKlineUpdate = vi.fn();
  const emitStreamHealth = vi.fn();

  let started: KlineStream[];

  const startWatching = (service: KlineStream): KlineStream => {
    started.push(service);
    service.start();
    service.subscribe(BTC, ONE_HOUR);
    return service;
  };

  const suspendProcessFor = (durationMs: number): void => {
    vi.setSystemTime(Date.now() + durationMs);
  };

  const sleepThroughOneTickAndWake = (): void => {
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);
    suspendProcessFor(SUSPENDED_FOR_MS);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);
  };

  const deliverKline = (): void => {
    const registrations = mockOn.mock.calls.filter((call) => call[0] === 'message');
    const listener = registrations[registrations.length - 1]![1] as Listener;
    listener({
      e: 'kline',
      k: {
        s: BTC,
        i: ONE_HOUR,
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

  const healthEvents = (): HealthEvent[] =>
    emitStreamHealth.mock.calls.map((call) => {
      const payload = call[0] as { marketType: string; status: string };
      return [payload.marketType, payload.status];
    });

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    started = [];
    const { getWebSocketService } = await import('../../services/websocket');
    (getWebSocketService as ReturnType<typeof vi.fn>).mockReturnValue({ emitKlineUpdate, emitStreamHealth });
  });

  afterEach(() => {
    for (const service of started) service.stop();
    vi.useRealTimers();
  });

  it.each([
    ['futures', () => new BinanceFuturesKlineStreamService()],
    ['spot', () => new BinanceKlineStreamService()],
  ])('does not flag a %s stream for the time the process was suspended', (_market, createService) => {
    startWatching(createService());

    sleepThroughOneTickAndWake();

    expect(emitStreamHealth).not.toHaveBeenCalled();
    expect(mockCloseAll).not.toHaveBeenCalled();
  });

  it('flags a stream that stays silent for the whole threshold counted from the wake', () => {
    startWatching(new BinanceFuturesKlineStreamService());
    sleepThroughOneTickAndWake();

    vi.advanceTimersByTime(STILL_INSIDE_THE_THRESHOLD_MS);
    expect(emitStreamHealth).not.toHaveBeenCalled();

    vi.advanceTimersByTime(WATCHDOG_TICK_MS);
    expect(healthEvents()).toEqual([['FUTURES', 'degraded']]);
    expect(mockCloseAll).toHaveBeenCalledTimes(1);
  });

  it('flags a later silence after the usual threshold once klines flowed again after the wake', () => {
    startWatching(new BinanceFuturesKlineStreamService());
    sleepThroughOneTickAndWake();
    deliverKline();

    vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS);

    expect(healthEvents()).toEqual([['FUTURES', 'degraded']]);
  });

  it('keeps a stream that was degraded before the suspension degraded and reconnects it at the wake', () => {
    startWatching(new BinanceFuturesKlineStreamService());
    vi.advanceTimersByTime(SILENCE_UNTIL_FORCED_RECONNECT_MS);
    expect(healthEvents()).toEqual([['FUTURES', 'degraded']]);
    expect(mockCloseAll).toHaveBeenCalledTimes(1);

    suspendProcessFor(SUSPENDED_FOR_MS);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(healthEvents()).toEqual([['FUTURES', 'degraded']]);
    expect(mockCloseAll).toHaveBeenCalledTimes(2);
  });

  it('counts a tick that is late by less than one interval as plain silence', () => {
    startWatching(new BinanceFuturesKlineStreamService());
    vi.advanceTimersByTime(SILENCE_SHORT_OF_THE_THRESHOLD_MS);

    suspendProcessFor(LATE_BY_LESS_THAN_ONE_TICK_MS);
    vi.advanceTimersByTime(WATCHDOG_TICK_MS);

    expect(healthEvents()).toEqual([['FUTURES', 'degraded']]);
  });

  it('logs how long the watchdog was not running when it resumes', () => {
    startWatching(new BinanceFuturesKlineStreamService());

    sleepThroughOneTickAndWake();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ marketType: 'FUTURES', watchdogGapMs: SUSPENDED_FOR_MS + WATCHDOG_TICK_MS }),
      expect.any(String),
    );
  });
});

describe('KlineUpdate type', () => {
  it('should have correct structure', () => {
    const update: KlineUpdate = {
      symbol: 'BTCUSDT',
      interval: '1h',
      marketType: 'SPOT',
      openTime: 1700000000000,
      closeTime: 1700003599999,
      open: '50000',
      high: '50500',
      low: '49500',
      close: '50200',
      volume: '1000',
      quoteVolume: '50000000',
      trades: 5000,
      takerBuyBaseVolume: '500',
      takerBuyQuoteVolume: '25000000',
      isClosed: true,
      timestamp: Date.now(),
    };

    expect(update.symbol).toBe('BTCUSDT');
    expect(update.interval).toBe('1h');
    expect(update.isClosed).toBe(true);
  });
});
