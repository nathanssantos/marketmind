import type { NotificationOptions, OperationResult } from '@shared/types/platformBridge';
import type { NotificationAdapter } from '../types';

const isPermissionGranted = async (): Promise<boolean> => {
  if (Notification.permission !== 'default') return Notification.permission === 'granted';
  return (await Notification.requestPermission()) === 'granted';
};

const showNotification = async ({ title, body, silent = false }: NotificationOptions): Promise<OperationResult> => {
  if (!('Notification' in window)) {
    return { success: false, error: 'Notifications not supported in this browser' };
  }

  try {
    if (!(await isPermissionGranted())) return { success: false, error: 'Notification permission denied' };
    new Notification(title, { body, silent });
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to show notification';
    return { success: false, error: message };
  }
};

export const createWebNotificationAdapter = (): NotificationAdapter => ({
  isSupported: () => Promise.resolve('Notification' in window),
  show: showNotification,
});
