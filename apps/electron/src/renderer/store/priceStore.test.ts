import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePriceStore } from './priceStore';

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
    for (let index = 0; index < SYMBOLS_KEPT; index++) updatePrice(`OLD${index}`, 1, 'websocket');
    vi.advanceTimersByTime(PAST_THE_STALE_LIMIT_MS);

    updatePrice('NEW', 2, 'websocket');

    expect(Object.keys(usePriceStore.getState().prices)).toEqual(['NEW']);
  });
});
