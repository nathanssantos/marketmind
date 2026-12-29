import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const { useWatcherStatusQuery } = vi.hoisted(() => ({
  useWatcherStatusQuery: vi.fn((..._args: unknown[]) => ({ data: undefined, isLoading: false })),
}));

vi.mock('../store/connectionStore', () => ({
  useConnectionStore: (select: (state: { wsConnected: boolean }) => unknown) => select({ wsConnected: true }),
}));
vi.mock('../utils/trpc', () => {
  const procedure = {
    useQuery: () => ({ data: undefined, isLoading: false }),
    useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
  const autoTrading = new Proxy({}, {
    get: (_target, name) => (name === 'getWatcherStatus' ? { useQuery: useWatcherStatusQuery } : procedure),
  });
  return { trpc: { useUtils: () => ({}), autoTrading } };
});

import { useBackendAutoTrading } from './useBackendAutoTrading';

describe('useBackendAutoTrading', () => {
  it('reads the watchers again while connected, because a rotation changes them without telling the screen', () => {
    renderHook(() => useBackendAutoTrading('wallet-1'));

    expect(useWatcherStatusQuery).toHaveBeenCalledWith(
      { walletId: 'wallet-1' },
      expect.objectContaining({ refetchInterval: expect.any(Number) }),
    );
  });
});
