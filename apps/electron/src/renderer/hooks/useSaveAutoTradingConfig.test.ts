import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { toastError, invalidate, handlers } = vi.hoisted(() => ({
  toastError: vi.fn(),
  invalidate: vi.fn(),
  handlers: { current: {} as { onSuccess?: () => void; onError?: (error: { message: string }) => void } },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./useToast', () => ({ useToast: () => ({ error: toastError }) }));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    useUtils: () => ({ autoTrading: { getConfig: { invalidate } } }),
    autoTrading: {
      updateConfig: {
        useMutation: (options: typeof handlers.current) => {
          handlers.current = options;
          return { mutate: vi.fn(), isPending: false };
        },
      },
    },
  },
}));

import { useSaveAutoTradingConfig } from './useSaveAutoTradingConfig';

describe('useSaveAutoTradingConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('says why the settings were not saved and shows the stored ones again', () => {
    renderHook(() => useSaveAutoTradingConfig());

    act(() => handlers.current.onError?.({ message: 'refused' }));

    expect(toastError).toHaveBeenCalledWith('watcherManager.saveFailed', 'refused');
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('loads the saved settings without a notice', () => {
    renderHook(() => useSaveAutoTradingConfig());

    act(() => handlers.current.onSuccess?.());

    expect(toastError).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
