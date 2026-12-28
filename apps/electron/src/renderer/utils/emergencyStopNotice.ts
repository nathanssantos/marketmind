import type { EmergencyStopProblem, MarketType } from '@marketmind/types';
import type { TFunction } from 'i18next';
import { showInFront } from './positionNotice';
import { toaster } from './toaster';
import { trpcErrorCodeOf } from './trpcErrorCode';

interface EmergencyStopResult {
  success: boolean;
  errors: string[];
  problems: EmergencyStopProblem[];
}

interface WalletToStop {
  walletType?: string | null;
  marketType?: MarketType | null;
}

export const emergencyStopQuestion = (t: TFunction, wallet: WalletToStop | null): string => {
  if ((wallet?.walletType ?? 'paper') === 'paper') return t('tradingProfiles.emergencyStop.confirmDescriptionPaper');
  if (wallet?.marketType === 'SPOT') return t('tradingProfiles.emergencyStop.confirmDescriptionSpot');
  return t('tradingProfiles.emergencyStop.confirmDescription');
};

const noticeId = (walletId: string): string => `emergency-stop:${walletId}`;

const describeResult = (t: TFunction, { errors, problems }: EmergencyStopResult): string[] =>
  problems.map(({ code, params }, index) =>
    t(`tradingProfiles.emergencyStop.problems.${code}`, { ...params, defaultValue: errors[index] }));

export const removeEmergencyStopNotice = (walletId: string): void => {
  const id = noticeId(walletId);
  if (toaster.isVisible(id)) toaster.dismiss(id);
};

const showUnfinished = (t: TFunction, walletId: string, lines: string[]): void => {
  showInFront({ title: t('tradingProfiles.emergencyStop.unfinishedTitle'), description: lines.join('\n') }, noticeId(walletId));
};

export const showEmergencyStopResult = (t: TFunction, walletId: string, result: EmergencyStopResult): void =>
  showUnfinished(t, walletId, describeResult(t, result));

export const showEmergencyStopFailure = (t: TFunction, walletId: string, error: unknown): void => {
  const reason = error instanceof Error ? error.message : String(error);
  const isAlreadyRunning = trpcErrorCodeOf(error) === 'CONFLICT';
  showUnfinished(t, walletId, [isAlreadyRunning ? reason : t('tradingProfiles.emergencyStop.didNotRunToTheEnd', { reason })]);
};
