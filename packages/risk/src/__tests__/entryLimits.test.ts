import { describe, expect, it } from 'vitest';
import { hasReachedMaxPositions } from '../entryLimits';

describe('hasReachedMaxPositions', () => {
  it('refuses another position from the configured maximum on', () => {
    expect(hasReachedMaxPositions({ openPositions: 1, maxConcurrentPositions: 2 })).toBe(false);
    expect(hasReachedMaxPositions({ openPositions: 2, maxConcurrentPositions: 2 })).toBe(true);
    expect(hasReachedMaxPositions({ openPositions: 7, maxConcurrentPositions: 2 })).toBe(true);
  });
});
