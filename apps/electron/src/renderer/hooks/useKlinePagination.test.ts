import { act, renderHook } from '@testing-library/react';
import type { TimeInterval } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchKlines, utils, latestKlinesOf } = vi.hoisted(() => {
  const fetch = vi.fn();
  return { fetchKlines: fetch, utils: { kline: { list: { fetch, invalidate: vi.fn() } } }, latestKlinesOf: vi.fn() };
});

vi.mock('../utils/trpc', () => ({
  trpc: {
    useUtils: () => utils,
    kline: { list: { useQuery: ({ symbol }: { symbol: string }) => ({ data: latestKlinesOf(symbol), isLoading: false, error: null, refetch: vi.fn() }) } },
  },
}));

import { useKlinePagination } from './useKlinePagination';

const klineAt = (openTime: number, close: string) => ({
  openTime,
  closeTime: openTime + 1,
  open: close,
  high: close,
  low: close,
  close,
  volume: '1',
  quoteVolume: null,
  trades: null,
  takerBuyBaseVolume: null,
  takerBuyQuoteVolume: null,
});

const LATEST: Record<string, ReturnType<typeof klineAt>[]> = {
  BTCUSDT: [klineAt(1_000, '60000')],
  ETHUSDT: [klineAt(1_000, '3000')],
};

const renderPagination = () =>
  renderHook(({ symbol }) => useKlinePagination({ symbol, interval: '1h' as TimeInterval, marketType: 'FUTURES', enabled: true }), {
    initialProps: { symbol: 'BTCUSDT' },
  });

describe('useKlinePagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestKlinesOf.mockImplementation((symbol: string) => LATEST[symbol]);
  });

  it('puts the older candles before the ones on screen', async () => {
    fetchKlines.mockResolvedValue([klineAt(500, '59000')]);
    const { result } = renderPagination();

    await act(() => result.current.loadOlderKlines());

    expect(result.current.allKlines.map(({ close }) => close)).toEqual(['59000', '60000']);
  });

  it('drops older candles that arrive after the symbol changed', async () => {
    let answer: ((klines: ReturnType<typeof klineAt>[]) => void) | undefined;
    fetchKlines.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { result, rerender } = renderPagination();
    let loading: Promise<void> = Promise.resolve();
    act(() => { loading = result.current.loadOlderKlines(); });

    rerender({ symbol: 'ETHUSDT' });
    await act(async () => {
      answer?.([klineAt(500, '59000')]);
      await loading;
    });

    expect(result.current.allKlines.map(({ close }) => close)).toEqual(['3000']);
  });
});
