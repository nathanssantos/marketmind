import { Callout, FormSection } from '@renderer/components/ui';
import { useUIPref } from '@renderer/store/preferencesStore';
import { Stack } from '@chakra-ui/react';
import { useTranslation } from 'react-i18next';
import { SettingSwitchRow } from './SettingSwitchRow';

export const NotificationsTab = () => {
  const { t } = useTranslation();

  const [orderToastsEnabled, setOrderToastsEnabled] = useUIPref<boolean>('orderToastsEnabled', true);
  const [setupToastsEnabled, setSetupToastsEnabled] = useUIPref<boolean>('setupToastsEnabled', true);
  const [liquidationRiskToastsEnabled, setLiquidationRiskToastsEnabled] = useUIPref<boolean>('liquidationRiskToastsEnabled', true);
  const [soundEnabled, setSoundEnabled] = useUIPref<boolean>('notificationSoundEnabled', false);

  return (
    <Stack gap={5}>
      <FormSection
        title={t('settings.notifications.toasts.title')}
        description={t('settings.notifications.toasts.description')}
      >
        <SettingSwitchRow
          label={t('settings.notifications.toasts.orderUpdates')}
          helper={t('settings.notifications.toasts.orderUpdatesHelper')}
          checked={orderToastsEnabled}
          onCheckedChange={setOrderToastsEnabled}
          testId="notifications-order-toasts"
        />
        <SettingSwitchRow
          label={t('settings.notifications.toasts.setupDetected')}
          helper={t('settings.notifications.toasts.setupDetectedHelper')}
          checked={setupToastsEnabled}
          onCheckedChange={setSetupToastsEnabled}
          testId="notifications-setup-toasts"
        />
        <SettingSwitchRow
          label={t('settings.notifications.toasts.liquidationRisk')}
          helper={t('settings.notifications.toasts.liquidationRiskHelper')}
          checked={liquidationRiskToastsEnabled}
          onCheckedChange={setLiquidationRiskToastsEnabled}
          testId="notifications-liquidation-risk-toasts"
        />
      </FormSection>

      <FormSection
        title={t('settings.notifications.sound.title')}
        description={t('settings.notifications.sound.description')}
      >
        <SettingSwitchRow
          label={t('settings.notifications.sound.enable')}
          helper={t('settings.notifications.sound.enableHelper')}
          checked={soundEnabled}
          onCheckedChange={setSoundEnabled}
          testId="notifications-sound-enabled"
        />
      </FormSection>

      <Callout tone="info" title={t('settings.notifications.comingSoon.title')}>
        {t('settings.notifications.comingSoon.description')}
      </Callout>
    </Stack>
  );
};
