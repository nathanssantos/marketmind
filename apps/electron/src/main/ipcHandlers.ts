import * as electron from 'electron';
import type { NotificationOptions, OpenChartResult, OperationResult } from '../shared/types/platformBridge';
import { debugLog } from './debugLog';
import type { UpdateManager } from './services/UpdateManager';

const { ipcMain, Notification, shell } = electron;

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : 'Unknown error');

export const setupUpdateIpcHandlers = (getUpdateManager: () => UpdateManager | null): void => {
  const requireUpdateManager = (): UpdateManager => {
    const updateManager = getUpdateManager();
    if (!updateManager) throw new Error('UpdateManager not initialized');
    return updateManager;
  };

  const runUpdateOperation = async (
    failureLog: string,
    operation: (updateManager: UpdateManager) => Promise<void> | void,
  ): Promise<OperationResult> => {
    try {
      await operation(requireUpdateManager());
      return { success: true };
    } catch (error) {
      console.error(failureLog, error);
      return { success: false, error: errorMessage(error) };
    }
  };

  ipcMain.handle('update:check', () =>
    runUpdateOperation('Failed to check for updates:', (updateManager) => updateManager.checkForUpdates()));

  ipcMain.handle('update:download', () =>
    runUpdateOperation('Failed to download update:', (updateManager) => updateManager.downloadUpdate()));

  ipcMain.handle('update:install', () =>
    runUpdateOperation('Failed to install update:', (updateManager) => updateManager.quitAndInstall()));

  ipcMain.handle('update:getInfo', () => requireUpdateManager().getUpdateInfo());

  ipcMain.handle('update:startAutoCheck', (_event, intervalHours: number) =>
    runUpdateOperation('Failed to start auto check:', (updateManager) => updateManager.startAutoCheckInterval(intervalHours)));

  ipcMain.handle('update:stopAutoCheck', () =>
    runUpdateOperation('Failed to stop auto check:', (updateManager) => updateManager.stopAutoCheckInterval()));
};

export const setupWindowHandlers = (
  createChartWindow: (symbol?: string, timeframe?: string) => number,
  getChartWindowIds: () => number[]
): void => {
  ipcMain.handle('window:openChart', (_event, symbol?: string, timeframe?: string): OpenChartResult => {
    try {
      return { success: true, windowId: createChartWindow(symbol, timeframe) };
    } catch (error) {
      console.error('Failed to open chart window:', error);
      return { success: false, error: errorMessage(error) };
    }
  });

  ipcMain.handle('window:getChartWindows', () => getChartWindowIds());
};

export interface DataFolderProvider {
  dataDir: string;
}

export const setupAppHandlers = (getStack: () => DataFolderProvider | null): void => {
  ipcMain.handle('app:getDataDir', () => getStack()?.dataDir ?? null);
  ipcMain.handle('app:openDataDir', async () => {
    const dataDir = getStack()?.dataDir;
    if (!dataDir) return;
    await shell.openPath(dataDir);
  });
};

const showNotification = (options: NotificationOptions): OperationResult => {
  debugLog('[Notification] show called with:', options);
  try {
    const supported = Notification.isSupported();
    debugLog('[Notification] isSupported:', supported);
    if (!supported) return { success: false, error: 'Notifications are not supported on this system' };

    const notification = new Notification({
      title: options.title,
      body: options.body,
      silent: options.silent ?? false,
      urgency: options.urgency ?? 'normal',
    });
    notification.on('show', () => debugLog('[Notification] Notification shown successfully'));
    notification.on('click', () => debugLog('[Notification] Notification clicked'));
    notification.on('close', () => debugLog('[Notification] Notification closed'));
    notification.show();
    debugLog('[Notification] notification.show() called');

    return { success: true };
  } catch (error) {
    console.error('[Notification] Failed to show notification:', error);
    return { success: false, error: errorMessage(error) };
  }
};

export const setupNotificationHandlers = (): void => {
  ipcMain.handle('notification:show', (_event, options: NotificationOptions) => showNotification(options));

  ipcMain.handle('notification:isSupported', () => {
    const supported = Notification.isSupported();
    debugLog('[Notification] isSupported check:', supported);
    return supported;
  });
};
