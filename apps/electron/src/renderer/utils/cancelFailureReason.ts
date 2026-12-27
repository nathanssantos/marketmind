import type { TFunction } from 'i18next';
import { trpcRefusalOf } from './trpcErrorCode';

const ENTRY_ALREADY_TRIGGERED = 'ENTRY_ALREADY_TRIGGERED';

export const cancelFailureReason = (error: unknown, t: TFunction): string | undefined => {
  if (trpcRefusalOf(error) === ENTRY_ALREADY_TRIGGERED) return t('trading.order.entryAlreadyTriggered');
  return error instanceof Error ? error.message : undefined;
};
