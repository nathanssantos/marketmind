import { Box, HStack } from '@chakra-ui/react';
import { FormRow, FormSection, Switch } from '@renderer/components/ui';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useToast } from '@renderer/hooks/useToast';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuShieldCheck, LuShieldX } from 'react-icons/lu';

export const TwoFactorSection = (): ReactElement => {
  const { t } = useTranslation();
  const { currentUser, toggleTwoFactor, isTogglingTwoFactor } = useBackendAuth();
  const { success: toastSuccess } = useToast();
  const report = useReportedAction();
  const isEnabled = currentUser?.twoFactorEnabled ?? false;
  const isEmailVerified = currentUser?.emailVerified ?? false;

  const changeTwoFactor = async (enabled: boolean): Promise<void> => {
    await toggleTwoFactor(enabled);
    toastSuccess(enabled ? t('settings.security.twoFactor.enabled') : t('settings.security.twoFactor.disabled'));
  };

  return (
    <FormSection
      title={t('settings.security.twoFactor.title')}
      description={t('settings.security.twoFactor.description')}
    >
      <FormRow
        label={
          <HStack gap={1.5} align="center">
            <Box color={isEnabled ? 'trading.profit' : 'fg.muted'} display="inline-flex">
              {isEnabled ? <LuShieldCheck /> : <LuShieldX />}
            </Box>
            <span>
              {isEnabled
                ? t('settings.security.twoFactor.activeLabel')
                : t('settings.security.twoFactor.inactiveLabel')}
            </span>
          </HStack>
        }
        helper={!isEmailVerified ? t('settings.security.twoFactor.requiresVerifiedEmail') : undefined}
      >
        <Switch
          checked={isEnabled}
          onCheckedChange={(enabled) => { void report(() => changeTwoFactor(enabled), t('settings.security.twoFactor.toggleFailed')); }}
          disabled={!isEmailVerified || isTogglingTwoFactor}
          aria-label={t('settings.security.twoFactor.title')}
          data-testid="security-2fa-toggle"
        />
      </FormRow>
    </FormSection>
  );
};
