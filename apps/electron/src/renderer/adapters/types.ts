import type {
  InstalledAppInfo,
  NotificationOptions,
  OpenChartResult,
  OperationResult,
  UpdateError,
  UpdateInfo,
  UpdateProgress,
} from '@shared/types/platformBridge';

export interface UpdateAdapter {
  isSupported: () => boolean;
  checkForUpdates: () => Promise<OperationResult>;
  downloadUpdate: () => Promise<OperationResult>;
  installUpdate: () => Promise<OperationResult>;
  getInfo: () => Promise<InstalledAppInfo>;
  startAutoCheck: (intervalHours: number) => Promise<OperationResult>;
  stopAutoCheck: () => Promise<OperationResult>;
  onChecking: (callback: () => void) => void;
  onAvailable: (callback: (info: UpdateInfo) => void) => void;
  onNotAvailable: (callback: (info: UpdateInfo) => void) => void;
  onDownloadProgress: (callback: (progress: UpdateProgress) => void) => void;
  onDownloaded: (callback: (info: UpdateInfo) => void) => void;
  onError: (callback: (error: UpdateError) => void) => void;
}

export interface NotificationAdapter {
  isSupported: () => Promise<boolean>;
  show: (options: NotificationOptions) => Promise<OperationResult>;
}

export interface WindowAdapter {
  openChart: (symbol?: string, timeframe?: string) => Promise<OpenChartResult>;
  getChartWindows: () => Promise<number[]>;
}

export interface ZoomAdapter {
  setFactor: (factor: number) => void;
  getFactor: () => number;
}

export interface PlatformAdapter {
  update: UpdateAdapter;
  notification: NotificationAdapter;
  window: WindowAdapter;
  zoom: ZoomAdapter;
  platform: 'electron' | 'web';
}
