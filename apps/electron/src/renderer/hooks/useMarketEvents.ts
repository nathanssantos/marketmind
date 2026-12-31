import { TIME_MS, type Kline, type MarketEvent } from '@marketmind/types';
import { loadMarketEvents } from '@renderer/services/calendar';
import { useCallback, useEffect, useState } from 'react';

const REFETCH_DEBOUNCE_MS = 500;
const PAST_DAYS = 60;
const FUTURE_DAYS = 30;

export interface UseMarketEventsProps {
  klines: Kline[];
  enabled?: boolean;
}

export interface UseMarketEventsReturn {
  events: MarketEvent[];
  refetch: () => void;
}

export const useMarketEvents = ({
  klines,
  enabled = true,
}: UseMarketEventsProps): UseMarketEventsReturn => {
  const [events, setEvents] = useState<MarketEvent[]>([]);
  const hasKlines = klines.length > 0;

  const fetchEvents = useCallback(async (): Promise<void> => {
    if (!enabled) return;

    const now = Date.now();
    try {
      setEvents(await loadMarketEvents(now - PAST_DAYS * TIME_MS.DAY, now + FUTURE_DAYS * TIME_MS.DAY));
    } catch (error) {
      console.error('Failed to load market events:', error);
      setEvents([]);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled || klines.length === 0) {
      setEvents([]);
      return;
    }

    const fetchTimeout = setTimeout(() => void fetchEvents(), REFETCH_DEBOUNCE_MS);
    return () => clearTimeout(fetchTimeout);
  }, [klines.length, enabled, fetchEvents]);

  const refetch = useCallback((): void => {
    if (hasKlines) void fetchEvents();
  }, [hasKlines, fetchEvents]);

  return { events, refetch };
};
