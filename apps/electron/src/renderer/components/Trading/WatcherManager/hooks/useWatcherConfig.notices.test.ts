import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { notices, mutate, mutation } = vi.hoisted(() => ({
  notices: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
  mutate: vi.fn(),
  mutation: { onSuccess: undefined as (() => void) | undefined },
}));

vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => notices }));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    useUtils: () => ({ autoTrading: { getConfig: { invalidate: vi.fn(), cancel: vi.fn(), setData: vi.fn() } } }),
    autoTrading: {
      getConfig: { useQuery: () => ({ data: undefined }) },
      updateConfig: {
        useMutation: ({ onSuccess }: typeof mutation) => {
          mutation.onSuccess = onSuccess;
          return { mutate };
        },
      },
    },
  },
}));

import { useWatcherConfig } from './useWatcherConfig';

const save = (changes: Record<string, unknown>[]): void => {
  const { result } = renderHook(() => useWatcherConfig('w1'));
  act(() => {
    for (const change of changes) result.current.handleConfigUpdate(change);
    vi.runAllTimers();
  });
  act(() => mutation.onSuccess?.());
};

describe('useWatcherConfig notices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the changes made close together in one request', () => {
    save([{ leverage: 3 }, { useTrendFilter: true }]);
    expect(mutate.mock.calls).toEqual([[{ walletId: 'w1', leverage: 3, useTrendFilter: true }]]);
    expect(notices.success).not.toHaveBeenCalled();
    expect(notices.info).not.toHaveBeenCalled();
  });

  it('says that the trailing stop was turned on', () => {
    save([{ trailingStopEnabled: true }]);
    expect(notices.success).toHaveBeenCalledWith('positionTrailingStop.trailingStopEnabled');
  });

  it('says that the trailing stop was turned off', () => {
    save([{ trailingStopEnabled: false }]);
    expect(notices.info).toHaveBeenCalledWith('positionTrailingStop.trailingStopDisabled');
  });
});
