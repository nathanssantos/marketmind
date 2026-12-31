import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePricesForSymbols, usePriceStore } from './priceStore';

const SYMBOLS_KEPT = 500;
const PAST_THE_STALE_LIMIT_MS = 6 * 60_000;

describe('updatePrice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usePriceStore.setState({ prices: {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    usePriceStore.setState({ prices: {} });
  });

  it('drops the stale prices when a new symbol arrives with the map full', () => {
    const { updatePrice } = usePriceStore.getState();
    for (let index = 0; index < SYMBOLS_KEPT; index++) updatePrice(`OLD${index}`, 1);
    vi.advanceTimersByTime(PAST_THE_STALE_LIMIT_MS);

    updatePrice('NEW', 2);

    expect(Object.keys(usePriceStore.getState().prices)).toEqual(['NEW']);
  });
});

describe('usePricesForSymbols', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usePriceStore.setState({ prices: {} });
  });
  afterEach(() => vi.useRealTimers());

  it('leaves out a symbol that has no price yet instead of showing zero', () => {
    const { result } = renderHook(() => usePricesForSymbols(['BTCUSDT', 'ETHUSDT']));

    act(() => {
      usePriceStore.getState().updatePrice('BTCUSDT', 60_000);
      vi.advanceTimersByTime(1_000);
    });

    expect(result.current).toEqual({ BTCUSDT: 60_000 });
  });

  it('shows only the last price of a burst', () => {
    const renders: Record<string, number>[] = [];
    renderHook(() => renders.push(usePricesForSymbols(['BTCUSDT'])));

    act(() => {
      for (const price of [1, 2, 3]) usePriceStore.getState().updatePrice('BTCUSDT', price);
      vi.advanceTimersByTime(1_000);
    });

    expect(renders).toEqual([{}, { BTCUSDT: 3 }]);
  });
});
