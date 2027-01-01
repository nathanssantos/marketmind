import { TIME_MS } from '@marketmind/types';

export const DEFAULT_QUERY_POLICY = {
  staleTime: 5 * TIME_MS.MINUTE,
  gcTime: 5 * TIME_MS.MINUTE,
} as const;

export const LIVE_TRADING_STALE_TIME_MS = 30 * TIME_MS.SECOND;
