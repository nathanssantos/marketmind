import { useCallback, useEffect, useState } from 'react';
import type { OperationResult, UpdateError, UpdateInfo, UpdateProgress } from '@shared/types/platformBridge';
import { usePlatform } from '../context/PlatformContext';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

interface AutoUpdate {
  status: UpdateStatus;
  updateInfo: UpdateInfo | null;
  progress: UpdateProgress | null;
  error: UpdateError | null;
  currentVersion: string;
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  startAutoCheck: (intervalHours?: number) => Promise<void>;
  stopAutoCheck: () => Promise<void>;
}

export const useAutoUpdate = (): AutoUpdate => {
  const { update } = usePlatform();
  const [status, setStatus] = useState<UpdateStatus>('idle');
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<UpdateError | null>(null);
  const [currentVersion, setCurrentVersion] = useState<string>('');

  useEffect(() => {
    if (!update.isSupported()) {
      setStatus('not-available');
      return;
    }

    const loadUpdateInfo = async () => {
      const info = await update.getInfo();
      setCurrentVersion(info.currentVersion);
    };

    void loadUpdateInfo();

    update.onChecking(() => {
      setStatus('checking');
      setError(null);
    });

    update.onAvailable((info) => {
      setStatus('available');
      setUpdateInfo(info);
    });

    update.onNotAvailable((info) => {
      setStatus('not-available');
      setUpdateInfo(info);
    });

    update.onDownloadProgress((progressInfo) => {
      setStatus('downloading');
      setProgress(progressInfo);
    });

    update.onDownloaded((info) => {
      setStatus('downloaded');
      setUpdateInfo(info);
      setProgress(null);
    });

    update.onError((errorInfo) => {
      setStatus('error');
      setError(errorInfo);
    });
  }, [update]);

  const runUpdateStep = useCallback(async (step: () => Promise<OperationResult>, failureMessage: string) => {
    if (!update.isSupported()) return;
    const result = await step();
    if (result.success) return;
    setError({ message: result.error ?? failureMessage });
    setStatus('error');
  }, [update]);

  const checkForUpdates = useCallback(
    () => runUpdateStep(() => update.checkForUpdates(), 'Failed to check for updates'),
    [runUpdateStep, update],
  );

  const downloadUpdate = useCallback(
    () => runUpdateStep(() => update.downloadUpdate(), 'Failed to download update'),
    [runUpdateStep, update],
  );

  const installUpdate = useCallback(
    () => runUpdateStep(() => update.installUpdate(), 'Failed to install update'),
    [runUpdateStep, update],
  );

  const startAutoCheck = useCallback(async (intervalHours = 6) => {
    if (!update.isSupported()) return;
    const result = await update.startAutoCheck(intervalHours);
    if (!result.success) {
      console.error('Failed to start auto-check:', result.error);
    }
  }, [update]);

  const stopAutoCheck = useCallback(async () => {
    if (!update.isSupported()) return;
    const result = await update.stopAutoCheck();
    if (!result.success) {
      console.error('Failed to stop auto-check:', result.error);
    }
  }, [update]);

  return {
    status,
    updateInfo,
    progress,
    error,
    currentVersion,
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    startAutoCheck,
    stopAutoCheck,
  };
};
