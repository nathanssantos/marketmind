import { Box, HStack } from '@chakra-ui/react';
import { Badge, Button, Field, FormSection, Input } from '@renderer/components/ui';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useToast } from '@renderer/hooks/useToast';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export const EmailSection = (): ReactElement => {
  const { t } = useTranslation();
  const { currentUser, resendVerificationEmail, isResendingVerification } = useBackendAuth();
  const { info: toastInfo } = useToast();
  const report = useReportedAction();
  const isVerified = !!currentUser?.emailVerified;

  const resendVerification = (): Promise<void> => report(async () => {
    await resendVerificationEmail();
    toastInfo(t('settings.account.email.verificationSent'));
  }, t('settings.account.errors.resendFailed'));

  return (
    <FormSection
      title={t('settings.account.email.title')}
      description={t('settings.account.email.description')}
    >
      <Field label={t('settings.account.email.label')}>
        <HStack>
          <Input value={currentUser?.email ?? ''} disabled flex={1} size="xs" />
          <Badge colorPalette={isVerified ? 'green' : 'orange'} size="sm" flexShrink={0} px={2}>
            {isVerified ? t('settings.account.email.verified') : t('settings.account.email.notVerified')}
          </Badge>
        </HStack>
      </Field>
      {!isVerified && (
        <Box>
          <Button
            size="xs"
            variant="outline"
            onClick={() => { void resendVerification(); }}
            loading={isResendingVerification}
            data-testid="account-resend-verification-button"
          >
            {t('settings.account.email.resend')}
          </Button>
        </Box>
      )}
    </FormSection>
  );
};
