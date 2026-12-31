import type { TimeInterval } from '@marketmind/types';

export const STOCHASTIC_HTF_MAPPING: Record<string, TimeInterval> = {
  '1m': '3m',
  '3m': '5m',
  '5m': '15m',
  '15m': '30m',
  '30m': '1h',
  '1h': '2h',
  '2h': '4h',
  '4h': '6h',
  '6h': '8h',
  '8h': '12h',
  '12h': '1d',
  '1d': '3d',
  '3d': '1w',
  '1w': '1M',
};

export const getOneStepAboveTimeframe = (interval: string): TimeInterval | null =>
  STOCHASTIC_HTF_MAPPING[interval] ?? null;
