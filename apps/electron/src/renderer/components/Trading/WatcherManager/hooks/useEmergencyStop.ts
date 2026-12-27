import { useTranslation } from 'react-i18next';
import { removeEmergencyStopNotice, showEmergencyStopFailure, showEmergencyStopResult } from '@renderer/utils/emergencyStopNotice';
import type { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';

interface EmergencyStopOptions {
  walletId: string;
  emergencyStop: ReturnType<typeof useBackendAutoTrading>['emergencyStop'];
  onFinished: () => void;
}

export const useEmergencyStop = ({ walletId, emergencyStop, onFinished }: EmergencyStopOptions): (() => Promise<void>) => {
  const { t } = useTranslation();

  return async () => {
    try {
      const result = await emergencyStop();
      if (!result.success) {
        showEmergencyStopResult(t, walletId, result);
        return;
      }
      removeEmergencyStopNotice(walletId);
      onFinished();
    } catch (error) {
      showEmergencyStopFailure(t, walletId, error);
    }
  };
};
