export interface UpdateInfo {
  version: string;
  releaseNotes?: string;
  releaseDate?: string;
}

export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export interface UpdateError {
  message: string;
  stack?: string;
}

export interface InstalledAppInfo {
  currentVersion: string;
  platform: string;
}

export interface NotificationOptions {
  title: string;
  body: string;
  silent?: boolean;
  urgency?: 'normal' | 'critical' | 'low';
}

export interface OperationResult {
  success: boolean;
  error?: string;
}

export interface OpenChartResult extends OperationResult {
  windowId?: number;
}
