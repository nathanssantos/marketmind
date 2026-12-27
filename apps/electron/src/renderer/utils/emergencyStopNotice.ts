import type { EmergencyStopProblem } from '@marketmind/types';
import type { TFunction } from 'i18next';
import { showInFront } from './positionNotice';
import { toaster } from './toaster';

interface EmergencyStopResult {
  success: boolean;
  errors: string[];
  problems: EmergencyStopProblem[];
}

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

export const showEmergencyStopFailure = (t: TFunction, walletId: string, error: unknown): void =>
  showUnfinished(t, walletId, [error instanceof Error ? error.message : String(error)]);
