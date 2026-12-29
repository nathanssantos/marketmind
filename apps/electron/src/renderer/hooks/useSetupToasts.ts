import type { SetupDetectedPayload } from '@marketmind/types';
import { useTranslation } from 'react-i18next';
import { useUIPref } from '../store/preferencesStore';
import { useSocketEvent, useUserChannelSubscription } from './socket';
import { useBackendAuth } from './useBackendAuth';
import { useStrategyName } from './useStrategyName';
import { useToast } from './useToast';

export const useSetupToasts = () => {
  const { t } = useTranslation();
  const { info } = useToast();
  const { currentUser } = useBackendAuth();
  const userId = currentUser?.id;
  const [setupToastsEnabled] = useUIPref<boolean>('setupToastsEnabled', true);
  const strategyName = useStrategyName();

  useUserChannelSubscription(userId);
  useSocketEvent(
    'setup-detected',
    ({ symbol, setup }: SetupDetectedPayload) => {
      if (!setupToastsEnabled) return;
      info(
        t('trading.notifications.setupDetected.title'),
        t('trading.notifications.setupDetected.body', {
          symbol,
          setupType: strategyName(setup.setupType),
          direction: ` ${setup.direction === 'LONG' ? '↑' : '↓'}`,
        }),
        { symbol },
      );
    },
    !!userId,
  );

  return null;
};
