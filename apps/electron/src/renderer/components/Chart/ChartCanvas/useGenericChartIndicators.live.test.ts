import type { Kline } from '@marketmind/types';
import type { KlineSource } from '@renderer/hooks/useKlineLiveStream';
import { useIndicatorStore } from '@renderer/store/indicatorStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGenericChartIndicators } from './useGenericChartIndicators';

const RECOMPUTE_WAIT_MS = 200;
const PERIOD = 3;

const klineOf = (index: number, close: number): Kline => ({
  openTime: index * 60_000, closeTime: index * 60_000 + 59_999, open: '1', high: String(close), low: '1', close: String(close), volume: '1',
  quoteVolume: '1', trades: 1, takerBuyBaseVolume: '1', takerBuyQuoteVolume: '1',
});

const klines = [1, 2, 3, 4].map((close, index) => klineOf(index, close));

const renderIndicators = () => {
  const subscribers = new Set<() => void>();
  const klineSource: KlineSource = {
    klinesRef: { current: klines },
    subscribe: (callback) => {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
  };
  const markDirty = vi.fn();
  const isRecentlyPanning = vi.fn(() => false);
  const managerRef = { current: { markDirty, isRecentlyPanning } as unknown as CanvasManager };
  const { result } = renderHook(() => 
    useGenericChartIndicators({ klines, externalContext: {}, managerRef, liveDataTarget: null, klineSource, panelId: 'panel' }),
  );
  const pushPrice = (close: number): void => {
    klineSource.klinesRef.current = [...klines.slice(0, -1), klineOf(3, close)];
    subscribers.forEach((notify) => notify());
  };
  const lastValue = (): number | null | undefined => [...result.current.outputsRef.current.values()][0]?.['value']?.at(-1);
  return { markDirty, isRecentlyPanning, pushPrice, lastValue };
};

describe('indicators on a live chart', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useIndicatorStore.setState({
      instances: [{ id: 'sma', userIndicatorId: 'sma', catalogType: 'sma', params: { period: PERIOD }, visible: true, panelId: 'panel' }],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    useIndicatorStore.setState({ instances: [] });
  });

  it('follows the price of the open candle and repaints the layer that holds the indicators', async () => {
    const { markDirty, pushPrice, lastValue } = renderIndicators();
    await act(() => vi.advanceTimersByTimeAsync(RECOMPUTE_WAIT_MS));
    expect(lastValue()).toBe(3);
    markDirty.mockClear();

    pushPrice(10);
    await act(() => vi.advanceTimersByTimeAsync(RECOMPUTE_WAIT_MS));

    expect(lastValue()).toBe(5);
    expect(markDirty).toHaveBeenCalledWith('klines');
  });

  it('waits for the drag to pause before computing again', async () => {
    const { isRecentlyPanning, pushPrice, lastValue } = renderIndicators();
    await act(() => vi.advanceTimersByTimeAsync(RECOMPUTE_WAIT_MS));
    isRecentlyPanning.mockReturnValue(true);

    pushPrice(10);
    await act(() => vi.advanceTimersByTimeAsync(RECOMPUTE_WAIT_MS));
    expect(lastValue()).toBe(3);

    isRecentlyPanning.mockReturnValue(false);
    await act(() => vi.advanceTimersByTimeAsync(RECOMPUTE_WAIT_MS));
    expect(lastValue()).toBe(5);
  });
});
