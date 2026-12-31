import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Kline } from '@marketmind/types';

vi.mock('../useKlineStream', () => ({
  useKlineStream: vi.fn(),
}));

import { useKlineLiveStream } from '../useKlineLiveStream';
import { useKlineStream } from '../useKlineStream';

const makeKline = (openTime: number, close = '100'): Kline => ({
  openTime,
  closeTime: openTime + 59_999,
  open: '100',
  high: '110',
  low: '90',
  close,
  volume: '1000',
  quoteVolume: '100000',
  trades: 50,
  takerBuyBaseVolume: '500',
  takerBuyQuoteVolume: '50000',
});

const BASE_TIME = 1700000000000;
const INTERVAL_MS_1H = 3_600_000;

const makeBaseKlines = (count: number, startTime = BASE_TIME): Kline[] =>
  Array.from({ length: count }, (_, i) => makeKline(startTime + i * INTERVAL_MS_1H));

describe('useKlineLiveStream', () => {
  let mockRefetch: Mock<() => Promise<unknown>>;
  let klineUpdateHandler: ((kline: any) => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockRefetch = vi.fn().mockResolvedValue(undefined);
    klineUpdateHandler = undefined;

    (useKlineStream as ReturnType<typeof vi.fn>).mockImplementation(
      ({ onKlineUpdate }: { onKlineUpdate: (kline: any) => void }) => {
        klineUpdateHandler = onKlineUpdate;
        return { isConnected: true, isSubscribing: false };
      }
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return baseKlines when no live updates', () => {
    const baseKlines = makeBaseKlines(5);
    const { result } = renderHook(() =>
      useKlineLiveStream({
        symbol: 'BTCUSDT',
        timeframe: '1h',
        marketType: 'FUTURES',
        baseKlines,
        enabled: true,
        refetchKlines: mockRefetch,
      })
    );

    expect(result.current.displayKlines).toBe(baseKlines);
  });

  it('should return empty array when baseKlines is undefined', () => {
    const { result } = renderHook(() =>
      useKlineLiveStream({
        symbol: 'BTCUSDT',
        timeframe: '1h',
        marketType: 'FUTURES',
        baseKlines: undefined,
        enabled: true,
        refetchKlines: mockRefetch,
      })
    );

    expect(result.current.displayKlines).toEqual([]);
  });

  it('should update live klines when new kline arrives (same openTime)', async () => {
    const baseKlines = makeBaseKlines(5);
    const lastBase = baseKlines[baseKlines.length - 1]!;

    const { result } = renderHook(() =>
      useKlineLiveStream({
        symbol: 'BTCUSDT',
        timeframe: '1h',
        marketType: 'FUTURES',
        baseKlines,
        enabled: true,
        refetchKlines: mockRefetch,
      })
    );

    await act(async () => {
      vi.advanceTimersByTime(200);
      klineUpdateHandler?.({
        symbol: 'BTCUSDT',
        interval: '1h',
        openTime: lastBase.openTime,
        closeTime: lastBase.closeTime,
        open: '100',
        high: '115',
        low: '90',
        close: '112',
        volume: '1500',
        isClosed: false,
        timestamp: Date.now(),
      });
      vi.advanceTimersByTime(200);
      await vi.runOnlyPendingTimersAsync();
    });

    const display = result.current.displayKlines;
    expect(display).toHaveLength(5);
    expect(display[display.length - 1]?.close).toBe('112');
  });

  it('should append new candle when openTime advances', async () => {
    const baseKlines = makeBaseKlines(5);
    const lastBase = baseKlines[baseKlines.length - 1]!;
    const newOpenTime = lastBase.openTime + INTERVAL_MS_1H;

    const { result } = renderHook(() =>
      useKlineLiveStream({
        symbol: 'BTCUSDT',
        timeframe: '1h',
        marketType: 'FUTURES',
        baseKlines,
        enabled: true,
        refetchKlines: mockRefetch,
      })
    );

    await act(async () => {
      vi.advanceTimersByTime(200);
      klineUpdateHandler?.({
        symbol: 'BTCUSDT',
        interval: '1h',
        openTime: newOpenTime,
        closeTime: newOpenTime + 3_599_999,
        open: '112',
        high: '115',
        low: '110',
        close: '113',
        volume: '800',
        isClosed: false,
        timestamp: Date.now(),
      });
      vi.advanceTimersByTime(200);
      await vi.runOnlyPendingTimersAsync();
    });

    expect(result.current.displayKlines).toHaveLength(6);
    expect(result.current.displayKlines[5]?.close).toBe('113');
  });

  it('should process isFinal updates immediately', async () => {
    const baseKlines = makeBaseKlines(3);
    const lastBase = baseKlines[baseKlines.length - 1]!;

    const { result } = renderHook(() =>
      useKlineLiveStream({
        symbol: 'BTCUSDT',
        timeframe: '1h',
        marketType: 'FUTURES',
        baseKlines,
        enabled: true,
        refetchKlines: mockRefetch,
      })
    );

    await act(async () => {
      klineUpdateHandler?.({
        symbol: 'BTCUSDT',
        interval: '1h',
        openTime: lastBase.openTime,
        closeTime: lastBase.closeTime,
        open: '100',
        high: '120',
        low: '90',
        close: '118',
        volume: '2000',
        isClosed: true,
        timestamp: Date.now(),
      });
      vi.advanceTimersByTime(200);
      await vi.runOnlyPendingTimersAsync();
    });

    const lastDisplay = result.current.displayKlines[result.current.displayKlines.length - 1];
    expect(lastDisplay?.close).toBe('118');
  });

  it('should reset live klines on symbol change', async () => {
    const baseKlines = makeBaseKlines(5);
    const lastBase = baseKlines[baseKlines.length - 1]!;

    const { result, rerender } = renderHook(
      ({ symbol }: { symbol: string }) =>
        useKlineLiveStream({
          symbol,
          timeframe: '1h',
          marketType: 'FUTURES',
          baseKlines,
          enabled: true,
          refetchKlines: mockRefetch,
        }),
      { initialProps: { symbol: 'BTCUSDT' } }
    );

    await act(async () => {
      vi.advanceTimersByTime(200);
      klineUpdateHandler?.({
        symbol: 'BTCUSDT',
        interval: '1h',
        openTime: lastBase.openTime + INTERVAL_MS_1H,
        closeTime: lastBase.openTime + INTERVAL_MS_1H + 3_599_999,
        open: '100',
        high: '110',
        low: '90',
        close: '105',
        volume: '500',
        isClosed: false,
        timestamp: Date.now(),
      });
      vi.advanceTimersByTime(200);
      await vi.runOnlyPendingTimersAsync();
    });

    expect(result.current.displayKlines).toHaveLength(6);

    rerender({ symbol: 'ETHUSDT' });

    expect(result.current.displayKlines).toBe(baseKlines);
  });

  it('never shows a live candle of the previous symbol', async () => {
    const btcKlines = makeBaseKlines(5);
    const ethKlines = btcKlines.map((kline) => ({ ...kline, close: '7' }));
    const shown: Record<string, Set<string>> = { BTCUSDT: new Set(), ETHUSDT: new Set() };
    const { rerender } = renderHook(
      ({ symbol, baseKlines }: { symbol: string; baseKlines: Kline[] }) => {
        const { displayKlines } = useKlineLiveStream({
          symbol, timeframe: '1h', marketType: 'FUTURES', baseKlines, enabled: true, refetchKlines: mockRefetch,
        });
        shown[symbol]?.add(displayKlines.at(-1)?.close ?? '');
      },
      { initialProps: { symbol: 'BTCUSDT', baseKlines: btcKlines } },
    );
    await act(async () => {
      klineUpdateHandler?.({ ...btcKlines.at(-1), close: '112', isClosed: true });
      await vi.runOnlyPendingTimersAsync();
    });

    rerender({ symbol: 'ETHUSDT', baseKlines: ethKlines });

    expect([...shown['BTCUSDT'] ?? []]).toEqual(['100', '112']);
    expect([...shown['ETHUSDT'] ?? []]).toEqual(['7']);
  });

  it('should trigger refetch when gap is detected', async () => {
    const baseKlines = makeBaseKlines(5);
    const lastBase = baseKlines[baseKlines.length - 1]!;
    const gapOpenTime = lastBase.openTime + INTERVAL_MS_1H * 5;

    renderHook(() =>
      useKlineLiveStream({
        symbol: 'BTCUSDT',
        timeframe: '1h',
        marketType: 'FUTURES',
        baseKlines,
        enabled: true,
        refetchKlines: mockRefetch,
      })
    );

    await act(async () => {
      vi.advanceTimersByTime(200);
      klineUpdateHandler?.({
        symbol: 'BTCUSDT',
        interval: '1h',
        openTime: gapOpenTime,
        closeTime: gapOpenTime + 3_599_999,
        open: '100',
        high: '110',
        low: '90',
        close: '105',
        volume: '500',
        isClosed: false,
        timestamp: Date.now(),
      });
      vi.advanceTimersByTime(200);
      await vi.runOnlyPendingTimersAsync();
    });

    expect(mockRefetch).toHaveBeenCalled();
  });
});
