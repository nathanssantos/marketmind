import { INTERVAL_MS } from '@marketmind/types';
import { logger } from '../logging/logger';

const DURATIONS: ReadonlyMap<string, number> = new Map(Object.entries(INTERVAL_MS));

export const getIntervalMs = (interval: string): number => {
  const duration = DURATIONS.get(interval);
  if (duration !== undefined) return duration;
  logger.warn({ interval }, 'Unknown interval, counting it as one hour');
  return INTERVAL_MS['1h'];
};
