import type { MarketType } from '@marketmind/types';
import { useCallback } from 'react';
import { useUIPref } from '../store/preferencesStore';
import { playNotificationSound } from '../utils/notificationSound';
import { toaster } from '../utils/toaster';

export interface ToastMeta {
  symbol?: string;
  marketType?: MarketType;
}

type ToastType = 'success' | 'error' | 'warning' | 'info';

type ShowToast = (title: string, description?: string, meta?: ToastMeta) => void;

const DURATION_MS: Record<ToastType, number> = { success: 3000, error: 5000, warning: 3000, info: 3000 };

export const useToast = (): Record<ToastType, ShowToast> => {
  const [soundEnabled] = useUIPref<boolean>('notificationSoundEnabled', false);

  const showToast = useCallback((type: ToastType, ...[title, description, meta]: Parameters<ShowToast>): void => {
    queueMicrotask(() => {
      toaster.create({ title, ...(description ? { description } : {}), type, duration: DURATION_MS[type], meta });
      if (soundEnabled) playNotificationSound(type);
    });
  }, [soundEnabled]);

  return {
    success: useCallback<ShowToast>((...message) => showToast('success', ...message), [showToast]),
    error: useCallback<ShowToast>((...message) => showToast('error', ...message), [showToast]),
    warning: useCallback<ShowToast>((...message) => showToast('warning', ...message), [showToast]),
    info: useCallback<ShowToast>((...message) => showToast('info', ...message), [showToast]),
  };
};
