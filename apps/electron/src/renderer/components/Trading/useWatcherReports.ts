import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useTranslation } from 'react-i18next';

type WatcherAction = () => Promise<unknown>;

interface WatcherReports {
  reportStart: (action: WatcherAction) => Promise<void>;
  reportStop: (action: WatcherAction) => Promise<void>;
  reportRotation: (action: WatcherAction) => Promise<void>;
}

export const useWatcherReports = (): WatcherReports => {
  const { t } = useTranslation();
  const report = useReportedAction();

  return {
    reportStart: (action) => report(action, t('tradingProfiles.watchers.startFailed')),
    reportStop: (action) => report(action, t('tradingProfiles.watchers.stopFailed')),
    reportRotation: (action) => report(action, t('tradingProfiles.watchers.rotationFailed')),
  };
};
