import { TIME_MS } from '@marketmind/types';
import type { BrowserWindow as BrowserWindowType } from 'electron';
import * as electron from 'electron';
import log from 'electron-log';
import type { UpdateInfo } from 'electron-updater';
import type { AppUpdaterEvents } from 'electron-updater/out/AppUpdater';
import * as electronUpdater from 'electron-updater';

const { app } = electron;
const { autoUpdater } = electronUpdater;

const DEFAULT_CHECK_INTERVAL_HOURS = 24;

export class UpdateManager {
  private readonly window: BrowserWindowType;
  private updateCheckInterval: NodeJS.Timeout | null = null;
  private readonly stopListeners: (() => void)[] = [];
  private readonly isDevelopment: boolean;

  constructor(window: BrowserWindowType) {
    this.window = window;
    this.isDevelopment = process.env['NODE_ENV'] === 'development';

    if (!this.isDevelopment) {
      this.setupAutoUpdater();
      this.setupEventHandlers();
      this.startAutoCheckInterval(DEFAULT_CHECK_INTERVAL_HOURS);
    } else {
      log.info('UpdateManager: Running in development mode, auto-updater disabled');
    }
  }

  private setupAutoUpdater(): void {
    autoUpdater.logger = log;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
  }

  private listen<EventName extends keyof AppUpdaterEvents>(eventName: EventName, listener: AppUpdaterEvents[EventName]): void {
    autoUpdater.on(eventName, listener);
    this.stopListeners.push(() => autoUpdater.off(eventName, listener));
  }

  private setupEventHandlers(): void {
    this.listen('checking-for-update', () => {
      log.info('Checking for updates...');
      this.window.webContents.send('update:checking');
    });

    this.listen('update-available', (info: UpdateInfo) => {
      log.info('Update available:', info.version);
      this.window.webContents.send('update:available', {
        version: info.version,
        releaseNotes: info.releaseNotes,
        releaseDate: info.releaseDate,
      });
    });

    this.listen('update-not-available', (info: UpdateInfo) => {
      log.info('Update not available. Current version is latest:', info.version);
      this.window.webContents.send('update:not-available', {
        version: info.version,
      });
    });

    this.listen('download-progress', (progressObj) => {
      const logMessage = `Download speed: ${progressObj.bytesPerSecond} - Downloaded ${progressObj.percent}% (${progressObj.transferred}/${progressObj.total})`;
      log.info(logMessage);

      this.window.webContents.send('update:download-progress', {
        percent: Math.round(progressObj.percent),
        transferred: progressObj.transferred,
        total: progressObj.total,
        bytesPerSecond: progressObj.bytesPerSecond,
      });
    });

    this.listen('update-downloaded', (info: UpdateInfo) => {
      log.info('Update downloaded:', info.version);
      this.window.webContents.send('update:downloaded', {
        version: info.version,
        releaseNotes: info.releaseNotes,
      });
    });

    this.listen('error', (error) => {
      log.error('Update error:', error);
      this.window.webContents.send('update:error', {
        message: error.message,
        stack: error.stack,
      });
    });
  }

  async checkForUpdates(): Promise<void> {
    if (this.isDevelopment) {
      log.info('UpdateManager: Skipping update check in development mode');
      return;
    }

    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      log.error('Error checking for updates:', error);
      throw error;
    }
  }

  async downloadUpdate(): Promise<void> {
    if (this.isDevelopment) {
      log.info('UpdateManager: Skipping download in development mode');
      return;
    }

    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      log.error('Error downloading update:', error);
      throw error;
    }
  }

  quitAndInstall(): void {
    if (this.isDevelopment) {
      log.info('UpdateManager: Skipping install in development mode');
      return;
    }

    try {
      autoUpdater.quitAndInstall(false, true);
    } catch (error) {
      log.error('Error installing update:', error);
      throw error;
    }
  }

  startAutoCheckInterval(intervalHours: number): void {
    if (this.isDevelopment) {
      log.info('UpdateManager: Skipping auto-check in development mode');
      return;
    }

    if (this.updateCheckInterval) {
      clearInterval(this.updateCheckInterval);
    }

    this.updateCheckInterval = setInterval(() => {
      void this.checkForUpdatesOrLog('Auto update check failed:');
    }, intervalHours * TIME_MS.HOUR);

    void this.checkForUpdatesOrLog('Initial update check failed:');
  }

  private async checkForUpdatesOrLog(failureLog: string): Promise<void> {
    try {
      await this.checkForUpdates();
    } catch (error) {
      log.error(failureLog, error);
    }
  }

  stopAutoCheckInterval(): void {
    if (this.updateCheckInterval) {
      clearInterval(this.updateCheckInterval);
      this.updateCheckInterval = null;
    }
  }

  dispose(): void {
    this.stopAutoCheckInterval();
    for (const stopListening of this.stopListeners.splice(0)) stopListening();
  }

  getUpdateInfo(): { currentVersion: string; platform: string } {
    return {
      currentVersion: app.getVersion(),
      platform: process.platform,
    };
  }
}
