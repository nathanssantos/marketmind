import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: unknown[]) => void;

const listeners: Record<string, Handler[]> = {};

const on = vi.fn((event: string, handler: Handler) => {
  listeners[event] = [...(listeners[event] ?? []), handler];
});
const off = vi.fn((event: string, handler: Handler) => {
  listeners[event] = (listeners[event] ?? []).filter((h) => h !== handler);
});

vi.mock('../socket', () => ({
  useSocketEvent: (event: string, handler: Handler, enabled = true): void => {
    if (!enabled) return;
    on(event, handler);
  },
}));

import { useStreamHealth } from '../useStreamHealth';

const emit = (event: string, payload: unknown) => {
  (listeners[event] ?? []).forEach((h) => h(payload));
};

const SILENCE_PAST_LOCAL_THRESHOLD_MS = 76_000;
const OTHER_MARKET_KLINE_EVERY_MS = 4_000;
const LOCAL_CHECK_MS = 15_000;
const SUSPENDED_FOR_MS = 900_000;
const STILL_INSIDE_THE_LOCAL_THRESHOLD_MS = 60_000;
const SILENCE_SHORT_OF_THE_LOCAL_THRESHOLD_MS = 45_000;
const LATE_BY_LESS_THAN_ONE_CHECK_MS = 14_000;
const LOCAL_SILENCE_REASON = 'local-silence-timeout';
const BACKEND_SILENCE_REASON = 'binance-stream-silent';
const BTC_1M_FUTURES = { symbol: 'BTCUSDT', interval: '1m', marketType: 'FUTURES' } as const;

type StreamTarget = Parameters<typeof useStreamHealth>[0];

const emitKline = (target: StreamTarget) => {
  emit('kline:update', { symbol: target.symbol, interval: target.interval });
};

const emitBackendDegraded = (target: StreamTarget) => {
  emit('stream:health', { ...target, status: 'degraded', reason: BACKEND_SILENCE_REASON, lastMessageAt: Date.now() });
};

const emitBackendHealthy = (target: StreamTarget) => {
  emit('stream:health', { ...target, status: 'healthy', lastMessageAt: Date.now() });
};

const suspendRendererFor = (durationMs: number) => {
  vi.setSystemTime(Date.now() + durationMs);
};

const sleepThroughOneCheckAndWake = (target: StreamTarget) => {
  act(() => {
    emitKline(target);
  });
  act(() => {
    vi.advanceTimersByTime(LOCAL_CHECK_MS);
    suspendRendererFor(SUSPENDED_FOR_MS);
    vi.advanceTimersByTime(LOCAL_CHECK_MS);
  });
};

const goSilentPastLocalThreshold = (target: StreamTarget) => {
  act(() => {
    emitKline(target);
  });
  act(() => {
    vi.advanceTimersByTime(SILENCE_PAST_LOCAL_THRESHOLD_MS);
  });
};

describe('useStreamHealth', () => {
  beforeEach(() => {
    Object.keys(listeners).forEach((k) => delete listeners[k]);
    on.mockClear();
    off.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts healthy and tracks backend stream:health events', () => {
    const { result } = renderHook(() =>
      useStreamHealth({ symbol: 'BTCUSDT', interval: '1m', marketType: 'FUTURES' }),
    );

    expect(result.current.status).toBe('healthy');

    act(() => {
      emit('stream:health', {
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'degraded',
        reason: 'binance-stream-silent',
        lastMessageAt: 1000,
      });
    });

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe('binance-stream-silent');

    act(() => {
      emit('stream:health', {
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'healthy',
        lastMessageAt: 2000,
      });
    });

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it('ignores events for a different symbol or interval', () => {
    const { result } = renderHook(() =>
      useStreamHealth({ symbol: 'BTCUSDT', interval: '1m', marketType: 'FUTURES' }),
    );

    act(() => {
      emit('stream:health', {
        symbol: 'ETHUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'degraded',
        lastMessageAt: 1000,
      });
      emit('stream:health', {
        symbol: 'BTCUSDT',
        interval: '5m',
        marketType: 'FUTURES',
        status: 'degraded',
        lastMessageAt: 1000,
      });
    });

    expect(result.current.status).toBe('healthy');
  });

  it('does NOT flip to healthy on kline:update (backend is source of truth)', () => {
    const { result } = renderHook(() =>
      useStreamHealth({ symbol: 'BTCUSDT', interval: '1m', marketType: 'FUTURES' }),
    );

    act(() => {
      emit('stream:health', {
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'degraded',
        lastMessageAt: 1000,
      });
    });

    expect(result.current.status).toBe('degraded');

    act(() => {
      emit('kline:update', { symbol: 'BTCUSDT', interval: '1m' });
    });

    expect(result.current.status).toBe('degraded');

    act(() => {
      emit('stream:health', {
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'healthy',
        lastMessageAt: 2000,
      });
    });
    expect(result.current.status).toBe('healthy');
  });

  it('kline:update keeps the local silence timer quiet even while backend reports degraded', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useStreamHealth({ symbol: 'BTCUSDT', interval: '1m', marketType: 'FUTURES' }),
    );

    act(() => {
      emit('stream:health', {
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'degraded',
        lastMessageAt: Date.now(),
      });
    });

    for (let i = 0; i < 5; i++) {
      act(() => {
        vi.advanceTimersByTime(15_000);
        emit('kline:update', { symbol: 'BTCUSDT', interval: '1m' });
      });
    }

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).not.toBe('local-silence-timeout');
  });

  it('marks degraded via local silence timer when no frames arrive', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useStreamHealth({ symbol: 'BTCUSDT', interval: '1m', marketType: 'FUTURES' }),
    );

    act(() => {
      emit('kline:update', { symbol: 'BTCUSDT', interval: '1m' });
    });

    expect(result.current.status).toBe('healthy');

    act(() => {
      vi.advanceTimersByTime(61_000);
      vi.advanceTimersByTime(15_000);
    });

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe('local-silence-timeout');
  });

  it('returns to healthy as soon as kline:update resumes after a local silence timeout', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    goSilentPastLocalThreshold(BTC_1M_FUTURES);
    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);

    act(() => {
      emitKline(BTC_1M_FUTURES);
    });

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it('keeps a local silence timeout when the kline that arrives belongs to the other market', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    goSilentPastLocalThreshold(BTC_1M_FUTURES);
    expect(result.current.status).toBe('degraded');

    act(() => {
      emit('kline:update', { symbol: BTC_1M_FUTURES.symbol, interval: BTC_1M_FUTURES.interval, marketType: 'SPOT' });
    });

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);
  });

  it('times out on local silence while only the other market keeps sending klines', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    act(() => {
      emitKline(BTC_1M_FUTURES);
    });
    for (let elapsed = 0; elapsed < SILENCE_PAST_LOCAL_THRESHOLD_MS; elapsed += OTHER_MARKET_KLINE_EVERY_MS) {
      act(() => {
        vi.advanceTimersByTime(OTHER_MARKET_KLINE_EVERY_MS);
        emit('kline:update', { symbol: BTC_1M_FUTURES.symbol, interval: BTC_1M_FUTURES.interval, marketType: 'SPOT' });
      });
    }

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);
  });

  it('does not time out on local silence for the time the renderer was suspended', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    sleepThroughOneCheckAndWake(BTC_1M_FUTURES);

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it('times out on local silence when no kline arrives for the whole threshold counted from the wake', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));
    sleepThroughOneCheckAndWake(BTC_1M_FUTURES);

    act(() => {
      vi.advanceTimersByTime(STILL_INSIDE_THE_LOCAL_THRESHOLD_MS);
    });
    expect(result.current.status).toBe('healthy');

    act(() => {
      vi.advanceTimersByTime(LOCAL_CHECK_MS);
    });
    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);
  });

  it('times out after the usual threshold on a later silence once klines flowed again after the wake', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));
    sleepThroughOneCheckAndWake(BTC_1M_FUTURES);

    goSilentPastLocalThreshold(BTC_1M_FUTURES);

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);
  });

  it('times out after the usual threshold counted from a backend report that arrives after the wake', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));
    sleepThroughOneCheckAndWake(BTC_1M_FUTURES);

    act(() => {
      emitBackendHealthy(BTC_1M_FUTURES);
    });
    act(() => {
      vi.advanceTimersByTime(SILENCE_PAST_LOCAL_THRESHOLD_MS);
    });

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);
  });

  it('counts a check that is late by less than one interval as plain local silence', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    act(() => {
      emitKline(BTC_1M_FUTURES);
    });
    act(() => {
      vi.advanceTimersByTime(SILENCE_SHORT_OF_THE_LOCAL_THRESHOLD_MS);
      suspendRendererFor(LATE_BY_LESS_THAN_ONE_CHECK_MS);
      vi.advanceTimersByTime(LOCAL_CHECK_MS);
    });

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);
  });

  it('follows a second local silence and a second resume after the first recovery', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    goSilentPastLocalThreshold(BTC_1M_FUTURES);
    goSilentPastLocalThreshold(BTC_1M_FUTURES);
    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);

    act(() => {
      emitKline(BTC_1M_FUTURES);
    });

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it('keeps a backend degraded when the local silence rule also fires and klines resume', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    act(() => {
      emitBackendDegraded(BTC_1M_FUTURES);
    });
    goSilentPastLocalThreshold(BTC_1M_FUTURES);

    act(() => {
      emitKline(BTC_1M_FUTURES);
    });

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(BACKEND_SILENCE_REASON);

    act(() => {
      emitBackendHealthy(BTC_1M_FUTURES);
    });

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it('keeps degraded when the backend reports degraded after a local silence timeout, even if klines resume', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    goSilentPastLocalThreshold(BTC_1M_FUTURES);
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);

    act(() => {
      emitBackendDegraded(BTC_1M_FUTURES);
    });
    act(() => {
      emitKline(BTC_1M_FUTURES);
    });

    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(BACKEND_SILENCE_REASON);

    act(() => {
      emitBackendHealthy(BTC_1M_FUTURES);
    });

    expect(result.current.status).toBe('healthy');
  });

  it('clears a later local silence timeout after the backend reported healthy again', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useStreamHealth(BTC_1M_FUTURES));

    act(() => {
      emitBackendDegraded(BTC_1M_FUTURES);
    });
    act(() => {
      emitBackendHealthy(BTC_1M_FUTURES);
    });
    expect(result.current.status).toBe('healthy');

    goSilentPastLocalThreshold(BTC_1M_FUTURES);
    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);

    act(() => {
      emitKline(BTC_1M_FUTURES);
    });

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it('clears a local silence timeout on the new symbol after leaving a backend-degraded symbol', () => {
    vi.useFakeTimers();
    const ethTarget = { ...BTC_1M_FUTURES, symbol: 'ETHUSDT' };
    const { result, rerender } = renderHook((target: StreamTarget) => useStreamHealth(target), {
      initialProps: BTC_1M_FUTURES,
    });

    act(() => {
      emitBackendDegraded(BTC_1M_FUTURES);
    });
    expect(result.current.status).toBe('degraded');

    rerender(ethTarget);
    expect(result.current.status).toBe('healthy');

    goSilentPastLocalThreshold(ethTarget);
    expect(result.current.status).toBe('degraded');
    expect(result.current.reason).toBe(LOCAL_SILENCE_REASON);

    act(() => {
      emitKline(ethTarget);
    });

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it.each([
    ['symbol', { ...BTC_1M_FUTURES, symbol: 'ETHUSDT' }],
    ['interval', { ...BTC_1M_FUTURES, interval: '5m' }],
    ['market type', { ...BTC_1M_FUTURES, marketType: 'SPOT' as const }],
  ])('resets a local silence timeout to healthy when the %s changes', (_changed, nextTarget) => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook((target: StreamTarget) => useStreamHealth(target), {
      initialProps: BTC_1M_FUTURES as StreamTarget,
    });

    goSilentPastLocalThreshold(BTC_1M_FUTURES);
    expect(result.current.status).toBe('degraded');

    rerender(nextTarget);

    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });

  it('resets state when target symbol/interval changes', () => {
    const { result, rerender } = renderHook(
      ({ symbol, interval }: { symbol: string; interval: string }) =>
        useStreamHealth({ symbol, interval, marketType: 'FUTURES' }),
      { initialProps: { symbol: 'BTCUSDT', interval: '1m' } },
    );

    act(() => {
      emit('stream:health', {
        symbol: 'BTCUSDT',
        interval: '1m',
        marketType: 'FUTURES',
        status: 'degraded',
        lastMessageAt: 1000,
      });
    });
    expect(result.current.status).toBe('degraded');

    rerender({ symbol: 'ETHUSDT', interval: '1m' });
    expect(result.current.status).toBe('healthy');
    expect(result.current.reason).toBeNull();
  });
});
