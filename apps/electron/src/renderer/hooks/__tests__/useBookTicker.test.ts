import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (payload: unknown) => void;
const THROTTLE_MS = 250;
const handlers = new Set<Handler>();

vi.mock('../socket', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    useSymbolStreamSubscription: vi.fn(),
    useSocketEvent: (_event: string, handler: Handler, enabled: boolean): void => {
      const latest = useRef(handler);
      latest.current = handler;
      useEffect(() => {
        if (!enabled) return;
        const listener: Handler = (payload) => latest.current(payload);
        handlers.add(listener);
        return () => { handlers.delete(listener); };
      }, [enabled]);
    },
  };
});

import { useBookTicker } from '../useBookTicker';

const quote = (symbol: string, bidPrice: number, askPrice: number, bidQty = 1) => {
  handlers.forEach((handler) => handler({ symbol, bidPrice, askPrice, bidQty, askQty: 1, timestamp: Date.now() }));
};

const renderQuote = () => {
  let renders = 0;
  const { result, rerender } = renderHook(({ symbol }) => {
    renders += 1;
    return useBookTicker(symbol);
  }, { initialProps: { symbol: 'BTCUSDT' } });
  return { result, rerender, renderCount: () => renders };
};

const passWindow = () => act(() => vi.advanceTimersByTimeAsync(THROTTLE_MS));

describe('useBookTicker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the latest quote at the end of each window', async () => {
    const { result } = renderQuote();
    act(() => quote('BTCUSDT', 100, 101));
    expect(result.current).toEqual({ bidPrice: 100, askPrice: 101 });

    act(() => { quote('BTCUSDT', 102, 103); quote('BTCUSDT', 104, 105); });
    await passWindow();

    expect(result.current).toEqual({ bidPrice: 104, askPrice: 105 });
  });

  it('does not redraw when only the quantities change', async () => {
    const { renderCount } = renderQuote();
    act(() => quote('BTCUSDT', 100, 101, 1));
    const before = renderCount();

    act(() => quote('BTCUSDT', 100, 101, 7));
    await passWindow();

    expect(renderCount()).toBe(before);
  });

  it('keeps its own quote when another symbol quotes after it in the same window', async () => {
    const { result } = renderQuote();
    act(() => quote('BTCUSDT', 100, 101));

    act(() => { quote('BTCUSDT', 102, 103); quote('ETHUSDT', 5, 6); });
    await passWindow();

    expect(result.current).toEqual({ bidPrice: 102, askPrice: 103 });
  });

  it('never shows the quote of the previous symbol', () => {
    const { result, rerender } = renderQuote();
    act(() => quote('BTCUSDT', 100, 101));

    rerender({ symbol: 'ETHUSDT' });
    expect(result.current).toEqual({ bidPrice: 0, askPrice: 0 });

    act(() => quote('ETHUSDT', 5, 6));
    expect(result.current).toEqual({ bidPrice: 0, askPrice: 0 });
  });
});
