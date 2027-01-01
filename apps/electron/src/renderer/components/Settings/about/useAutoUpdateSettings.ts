import { DEFAULT_AUTO_UPDATE_SETTINGS } from '@/renderer/constants/defaults';
import { useAutoUpdate } from '@/renderer/hooks/useAutoUpdate';
import { useDebounceCallback } from '@/renderer/hooks/useDebounceCallback';
import { useUIPref } from '@/renderer/store/preferencesStore';
import { useEffect } from 'react';

const SAVE_DEBOUNCE_MS = 300;

interface AutoUpdateSettings extends Pick<ReturnType<typeof useAutoUpdate>, 'status' | 'updateInfo' | 'checkForUpdates'> {
  isAutoCheckOn: boolean;
  isAutoDownloadOn: boolean;
  intervalHours: number;
  changeAutoCheck: (isOn: boolean) => void;
  changeAutoDownload: (isOn: boolean) => void;
  changeInterval: (hours: number) => void;
  resetToDefaults: () => void;
}

export const useAutoUpdateSettings = (): AutoUpdateSettings => {
  const defaults = DEFAULT_AUTO_UPDATE_SETTINGS;
  const [isAutoCheckOn, setIsAutoCheckOn] = useUIPref<boolean>('autoCheckUpdates', defaults.autoCheckUpdates);
  const [isAutoDownloadOn, setIsAutoDownloadOn] = useUIPref<boolean>('autoDownloadUpdates', defaults.autoDownloadUpdates);
  const [intervalHours, setIntervalHours] = useUIPref<number>('updateCheckInterval', defaults.updateCheckInterval);
  const saveIntervalWhenDragStops = useDebounceCallback(setIntervalHours, SAVE_DEBOUNCE_MS);

  const { status, updateInfo, checkForUpdates, downloadUpdate, startAutoCheck, stopAutoCheck } = useAutoUpdate();

  useEffect(() => {
    if (status === 'available' && isAutoDownloadOn) void downloadUpdate();
  }, [status, isAutoDownloadOn, downloadUpdate]);

  const applyAutoCheck = (isOn: boolean, hours: number): void => {
    setIsAutoCheckOn(isOn);
    if (isOn) void startAutoCheck(hours);
    else void stopAutoCheck();
  };

  return {
    status,
    updateInfo,
    checkForUpdates,
    isAutoCheckOn,
    isAutoDownloadOn,
    intervalHours,
    changeAutoCheck: (isOn) => applyAutoCheck(isOn, intervalHours),
    changeAutoDownload: setIsAutoDownloadOn,
    changeInterval: (hours) => {
      saveIntervalWhenDragStops(hours);
      if (!isAutoCheckOn) return;
      void stopAutoCheck();
      void startAutoCheck(hours);
    },
    resetToDefaults: () => {
      applyAutoCheck(defaults.autoCheckUpdates, defaults.updateCheckInterval);
      setIsAutoDownloadOn(defaults.autoDownloadUpdates);
      setIntervalHours(defaults.updateCheckInterval);
    },
  };
};
