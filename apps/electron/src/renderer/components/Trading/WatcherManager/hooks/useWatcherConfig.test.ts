import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { toastError, invalidate, mutate, mutation } = vi.hoisted(() => ({
  toastError: vi.fn(),
  invalidate: vi.fn(),
  mutate: vi.fn(),
  mutation: { onError: undefined as ((error: { message: string }) => void) | undefined },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@renderer/hooks/useToast', () => ({
  useToast: () => ({ success: vi.fn(), info: vi.fn(), error: toastError }),
}));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    useUtils: () => ({ autoTrading: { getConfig: { invalidate, cancel: vi.fn(), setData: vi.fn() } } }),
    autoTrading: {
      getConfig: { useQuery: () => ({ data: undefined }) },
      updateConfig: {
        useMutation: (options: { onError?: typeof mutation.onError }) => {
          mutation.onError = options.onError;
          return { mutate };
        },
      },
    },
  },
}));

import { useWatcherConfig } from './useWatcherConfig';

describe('useWatcherConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows why a change was refused and loads the stored settings again', () => {
    const { result } = renderHook(() => useWatcherConfig('wallet-1'));

    act(() => {
      result.current.handleConfluenceMinScoreChange(61);
      vi.runAllTimers();
    });
    expect(mutate).toHaveBeenCalledWith({ walletId: 'wallet-1', confluenceMinScore: 61 });
    act(() => mutation.onError?.({ message: 'refused' }));

    expect(toastError).toHaveBeenCalledWith('watcherManager.saveFailed', 'refused');
    expect(invalidate).toHaveBeenCalledWith({ walletId: 'wallet-1' });
  });

  it('does not overwrite a newer change that was not sent yet', () => {
    const { result } = renderHook(() => useWatcherConfig('wallet-1'));

    act(() => result.current.handleConfluenceMinScoreChange(62));
    act(() => mutation.onError?.({ message: 'refused' }));

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
