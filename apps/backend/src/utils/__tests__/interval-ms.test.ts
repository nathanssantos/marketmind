import { INTERVAL_MS } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../logging/logger';
import { getIntervalMs } from '../interval-ms';

vi.mock('../../logging/logger', () => ({ logger: { warn: vi.fn() } }));

describe('getIntervalMs', () => {
  beforeEach(() => { vi.mocked(logger.warn).mockClear(); });

  it.each(Object.entries(INTERVAL_MS))('gives the duration of %s', (interval, duration) => {
    expect(getIntervalMs(interval)).toBe(duration);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each(['', '5x', 'h', 'toString'])('counts the unknown interval "%s" as one hour and warns', (interval) => {
    expect(getIntervalMs(interval)).toBe(INTERVAL_MS['1h']);
    expect(logger.warn).toHaveBeenCalledWith({ interval }, expect.any(String));
  });
});
