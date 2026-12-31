import { TIME_MS } from '@marketmind/types';

const FIVE_MINUTES = 5 * TIME_MS.MINUTE;

export const LIVE_REFRESH = { staleTime: TIME_MS.MINUTE, refetchInterval: TIME_MS.MINUTE } as const;
export const MARKET_REFRESH = { staleTime: FIVE_MINUTES, refetchInterval: FIVE_MINUTES } as const;
export const DAILY_METRIC_REFRESH = { staleTime: TIME_MS.HOUR, refetchInterval: TIME_MS.HOUR } as const;
