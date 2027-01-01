import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invalidate, utils } = vi.hoisted(() => {
  const invalidateQuery = vi.fn(() => Promise.resolve());
  const anyQuery: unknown = new Proxy({}, { get: (_target, key) => (key === 'invalidate' ? invalidateQuery : anyQuery) });
  return { invalidate: invalidateQuery, utils: anyQuery };
});
vi.mock('../../utils/trpc', () => ({ trpc: { useUtils: () => utils } }));

import { useScheduledRefresh } from './useScheduledRefresh';

const PAST_EVERY_DELAY_MS = 5_000;

describe('useScheduledRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invalidate.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('refreshes again for a new wallet after a refresh was due with no wallet', () => {
    const { result, rerender } = renderHook(({ walletId }) => useScheduledRefresh(walletId), {
      initialProps: { walletId: undefined as string | undefined },
    });
    result.current('positions');
    vi.advanceTimersByTime(PAST_EVERY_DELAY_MS);
    expect(invalidate).not.toHaveBeenCalled();

    rerender({ walletId: 'wallet-2' });
    result.current('positions');
    vi.advanceTimersByTime(PAST_EVERY_DELAY_MS);

    expect(invalidate).toHaveBeenCalled();
  });
});
