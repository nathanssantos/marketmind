import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';
import type {
  InstalledAppInfo,
  NotificationOptions,
  OpenChartResult,
  OperationResult,
  UpdateError,
  UpdateInfo,
  UpdateProgress,
} from '../shared/types/platformBridge';
import { readRendererBackendUrl } from './rendererBackendArgument';

const invoke = async <TResult>(channel: string, ...args: unknown[]): Promise<TResult> => {
  const result: unknown = await ipcRenderer.invoke(channel, ...args);
  return result as TResult;
};

const forwardPayload = <TPayload>(callback: (payload: TPayload) => void) =>
  (_event: IpcRendererEvent, payload: TPayload): void => callback(payload);

const API = {
  backend: {
    url: readRendererBackendUrl(process.argv),
  },

  app: {
    getDataDir: () => invoke<string | null>('app:getDataDir'),
    openDataDir: async (): Promise<void> => { await ipcRenderer.invoke('app:openDataDir'); },
  },

  update: {
    checkForUpdates: () => invoke<OperationResult>('update:check'),
    downloadUpdate: () => invoke<OperationResult>('update:download'),
    installUpdate: () => invoke<OperationResult>('update:install'),
    getInfo: () => invoke<InstalledAppInfo>('update:getInfo'),
    startAutoCheck: (intervalHours: number) => invoke<OperationResult>('update:startAutoCheck', intervalHours),
    stopAutoCheck: () => invoke<OperationResult>('update:stopAutoCheck'),

    onChecking: (callback: () => void) => { ipcRenderer.on('update:checking', () => callback()); },
    onAvailable: (callback: (info: UpdateInfo) => void) => { ipcRenderer.on('update:available', forwardPayload(callback)); },
    onNotAvailable: (callback: (info: UpdateInfo) => void) => { ipcRenderer.on('update:not-available', forwardPayload(callback)); },
    onDownloadProgress: (callback: (progress: UpdateProgress) => void) => { ipcRenderer.on('update:download-progress', forwardPayload(callback)); },
    onDownloaded: (callback: (info: UpdateInfo) => void) => { ipcRenderer.on('update:downloaded', forwardPayload(callback)); },
    onError: (callback: (error: UpdateError) => void) => { ipcRenderer.on('update:error', forwardPayload(callback)); },
  },

  notification: {
    show: (options: NotificationOptions) => invoke<OperationResult>('notification:show', options),
    isSupported: () => invoke<boolean>('notification:isSupported'),
  },

  window: {
    openChart: (symbol?: string, timeframe?: string) => invoke<OpenChartResult>('window:openChart', symbol, timeframe),
    getChartWindows: () => invoke<number[]>('window:getChartWindows'),
  },

  zoom: {
    setFactor: (factor: number) => { webFrame.setZoomFactor(factor); },
    getFactor: () => webFrame.getZoomFactor(),
  },
} as const;

contextBridge.exposeInMainWorld('electron', API);

export type ElectronAPI = typeof API;
