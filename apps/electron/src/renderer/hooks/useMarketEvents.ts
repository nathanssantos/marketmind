import { TIME_MS, type Kline, type MarketEvent } from '@marketmind/types';
import { listMarketSessionEvents } from '@renderer/services/calendar';
import { useMemo } from 'react';

const PAST_DAYS = 60;
const FUTURE_DAYS = 30;
const NO_EVENTS: MarketEvent[] = [];

export const useMarketEvents = (klines: Kline[], isEnabled: boolean): MarketEvent[] => {
  const lastOpenTime = klines.at(-1)?.openTime;
  const lastDay = lastOpenTime === undefined ? null : Math.floor(lastOpenTime / TIME_MS.DAY);

  return useMemo(() => {
    if (!isEnabled || lastDay === null) return NO_EVENTS;
    return listMarketSessionEvents((lastDay - PAST_DAYS) * TIME_MS.DAY, (lastDay + 1 + FUTURE_DAYS) * TIME_MS.DAY);
  }, [isEnabled, lastDay]);
};
