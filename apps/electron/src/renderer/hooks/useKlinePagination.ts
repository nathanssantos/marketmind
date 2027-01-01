import type { TimeInterval, Kline, MarketType } from '@marketmind/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CHART_INITIAL_LOAD, CHART_PAGE_SIZE } from '../constants/defaults';
import { trpc } from '../utils/trpc';
import { useOnChange } from './useOnChange';

interface UseKlinePaginationProps {
  symbol: string;
  interval: TimeInterval;
  marketType: MarketType;
  enabled: boolean;
}

interface UseKlinePaginationReturn {
  allKlines: Kline[];
  hasMore: boolean;
  loadOlderKlines: () => Promise<void>;
  isInitialLoading: boolean;
  error: Error | null;
  refetch: () => Promise<unknown>;
}

const parseTimestamp = (time: unknown): number => {
  if (typeof time === 'string') return new Date(time).getTime();
  if (time instanceof Date) return time.getTime();
  return Number(time);
};

const mapToKline = (k: {
  openTime: unknown;
  closeTime: unknown;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  quoteVolume: string | null;
  trades: number | null;
  takerBuyBaseVolume: string | null;
  takerBuyQuoteVolume: string | null;
}): Kline => ({
  openTime: parseTimestamp(k.openTime),
  closeTime: parseTimestamp(k.closeTime),
  open: k.open,
  high: k.high,
  low: k.low,
  close: k.close,
  volume: k.volume,
  quoteVolume: k.quoteVolume ?? '0',
  trades: k.trades ?? 0,
  takerBuyBaseVolume: k.takerBuyBaseVolume ?? '0',
  takerBuyQuoteVolume: k.takerBuyQuoteVolume ?? '0',
});

export const useKlinePagination = ({
  symbol,
  interval,
  marketType,
  enabled,
}: UseKlinePaginationProps): UseKlinePaginationReturn => {
  const [olderKlines, setOlderKlines] = useState<Kline[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const loadingRef = useRef(false);
  const seriesRef = useRef(0);
  const utils = trpc.useUtils();

  const initialQuery = trpc.kline.list.useQuery(
    { symbol, interval, marketType, limit: CHART_INITIAL_LOAD },
    { enabled: enabled && !!symbol && !!interval, staleTime: 0 },
  );

  useOnChange([symbol, interval, marketType], () => {
    setOlderKlines([]);
    setHasMore(true);
  });

  useEffect(() => {
    seriesRef.current += 1;
    void utils.kline.list.invalidate({ symbol, interval, marketType });
    loadingRef.current = false;
  }, [symbol, interval, marketType, utils.kline.list]);

  const baseKlines = useMemo(
    () => (initialQuery.data ? initialQuery.data.map(mapToKline) : []),
    [initialQuery.data],
  );

  const allKlines = useMemo(
    () => (olderKlines.length > 0 ? [...olderKlines, ...baseKlines] : baseKlines),
    [olderKlines, baseKlines],
  );

  const loadOlderKlines = useCallback(async () => {
    const [oldestKline] = allKlines;
    if (loadingRef.current || !hasMore || !oldestKline) return;

    const requestedSeries = seriesRef.current;
    loadingRef.current = true;
    try {
      const older = await utils.kline.list.fetch({
        symbol,
        interval,
        marketType,
        endTime: new Date(oldestKline.openTime - 1),
        limit: CHART_PAGE_SIZE,
      });
      if (seriesRef.current !== requestedSeries) return;

      setOlderKlines((current) => [...older.map(mapToKline), ...current]);
      if (older.length < CHART_PAGE_SIZE) setHasMore(false);
    } finally {
      if (seriesRef.current === requestedSeries) loadingRef.current = false;
    }
  }, [allKlines, hasMore, symbol, interval, marketType, utils.kline.list]);

  return {
    allKlines,
    hasMore,
    loadOlderKlines,
    isInitialLoading: initialQuery.isLoading,
    error: initialQuery.error ? new Error(initialQuery.error.message) : null,
    refetch: initialQuery.refetch,
  };
};
