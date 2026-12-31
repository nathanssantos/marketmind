import type { UpdateError, UpdateInfo, UpdateProgress } from '@shared/types/platformBridge';
import type { UpdateAdapter } from '../types';

const getAppVersion = (): string => {
  const version = import.meta.env['VITE_APP_VERSION'];
  return typeof version === 'string' ? version : '0.0.0';
};

type UpdateCallback = () => void;
type InfoCallback = (info: UpdateInfo) => void;
type ProgressCallback = (progress: UpdateProgress) => void;
type ErrorCallback = (error: UpdateError) => void;

const MAX_CALLBACKS = 10;

const callbacks: {
  checking: UpdateCallback[];
  available: InfoCallback[];
  notAvailable: InfoCallback[];
  downloadProgress: ProgressCallback[];
  downloaded: InfoCallback[];
  error: ErrorCallback[];
} = {
  checking: [],
  available: [],
  notAvailable: [],
  downloadProgress: [],
  downloaded: [],
  error: [],
};

const addCallback = <T>(list: T[], callback: T): void => {
  if (list.length >= MAX_CALLBACKS) {
    list.shift();
  }
  list.push(callback);
};

const notifyCallbacks = <T>(list: ((arg: T) => void)[], arg: T) => {
  list.forEach(cb => cb(arg));
};

const notifyOnceInstalled = (worker: ServiceWorker, onAvailable: InfoCallback): void => {
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed' && navigator.serviceWorker.controller) onAvailable({ version: 'new' });
  });
};

const watchServiceWorkerUpdates = (onAvailable: InfoCallback): void => {
  void navigator.serviceWorker.ready.then((registration) => {
    registration.addEventListener('updatefound', () => {
      if (registration.installing) notifyOnceInstalled(registration.installing, onAvailable);
    });
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    notifyCallbacks(callbacks.downloaded, { version: 'new' });
  });
};

export const createWebUpdateAdapter = (): UpdateAdapter => ({
  isSupported: () => 'serviceWorker' in navigator,

  checkForUpdates: async () => {
    if (!('serviceWorker' in navigator)) {
      return { success: false, error: 'Service Worker not supported' };
    }

    try {
      notifyCallbacks(callbacks.checking, undefined);

      const registration = await navigator.serviceWorker.ready;
      await registration.update();

      if (registration.waiting) {
        const info: UpdateInfo = { version: 'new' };
        notifyCallbacks(callbacks.available, info);
      } else {
        const info: UpdateInfo = { version: getAppVersion() };
        notifyCallbacks(callbacks.notAvailable, info);
      }

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to check for updates';
      notifyCallbacks(callbacks.error, { message });
      return { success: false, error: message };
    }
  },

  downloadUpdate: () => Promise.resolve({ success: true }),

  installUpdate: async () => {
    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }

      window.location.reload();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to install update';
      return { success: false, error: message };
    }
  },

  getInfo: () => Promise.resolve({ currentVersion: getAppVersion(), platform: 'web' }),

  startAutoCheck: () => Promise.resolve({ success: true }),

  stopAutoCheck: () => Promise.resolve({ success: true }),

  onChecking: (callback: UpdateCallback) => {
    addCallback(callbacks.checking, callback);
  },

  onAvailable: (callback: InfoCallback) => {
    addCallback(callbacks.available, callback);
    if ('serviceWorker' in navigator) watchServiceWorkerUpdates(callback);
  },

  onNotAvailable: (callback: InfoCallback) => {
    addCallback(callbacks.notAvailable, callback);
  },

  onDownloadProgress: (callback: ProgressCallback) => {
    addCallback(callbacks.downloadProgress, callback);
  },

  onDownloaded: (callback: InfoCallback) => {
    addCallback(callbacks.downloaded, callback);
  },

  onError: (callback: ErrorCallback) => {
    addCallback(callbacks.error, callback);
  },
});
