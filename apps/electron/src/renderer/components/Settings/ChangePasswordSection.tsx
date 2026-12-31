import { Box, Stack } from '@chakra-ui/react';
import { validatePassword } from '@marketmind/utils';
import { Button, Field, FormSection, PasswordInput, PasswordStrengthMeter } from '@renderer/components/ui';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useToast } from '@renderer/hooks/useToast';
import { trpc } from '@renderer/utils/trpc';
import { useState, type ReactElement, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';

export const ChangePasswordSection = (): ReactElement => {
  const { t } = useTranslation();
  const { changePassword, isChangingPassword } = useBackendAuth();
  const { success: toastSuccess } = useToast();
  const report = useReportedAction();
  const utils = trpc.useUtils();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const isNewPasswordWeak = newPassword.length > 0 && !validatePassword(newPassword).valid;
  const hasMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const isComplete = [currentPassword, newPassword].every((password) => password.length > 0);
  const canSubmit = isComplete && !isNewPasswordWeak && newPassword === confirmPassword && !isChangingPassword;

  const savePassword = async (): Promise<void> => {
    await changePassword(currentPassword, newPassword);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    toastSuccess(t('settings.security.password.changeSuccess'));
    void utils.auth.listSessions.invalidate();
  };

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    if (canSubmit) void report(savePassword, t('settings.security.password.changeFailed'));
  };

  return (
    <FormSection
      title={t('settings.security.password.title')}
      description={t('settings.security.password.description')}
    >
      <form onSubmit={handleSubmit}>
        <Stack gap={2.5} maxW="380px">
          <Field label={t('settings.security.password.current')}>
            <PasswordInput
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              size="sm"
              data-testid="security-current-password"
            />
          </Field>
          <Field
            label={t('settings.security.password.new')}
            invalid={isNewPasswordWeak}
          >
            <PasswordInput
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              size="sm"
              data-testid="security-new-password"
            />
            <PasswordStrengthMeter password={newPassword} />
          </Field>
          <Field
            label={t('settings.security.password.confirm')}
            invalid={hasMismatch}
            errorText={hasMismatch ? t('settings.security.password.mismatch') : undefined}
          >
            <PasswordInput
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              size="sm"
              data-testid="security-confirm-password"
            />
          </Field>
          <Box>
            <Button
              type="submit"
              size="sm"
              disabled={!canSubmit}
              loading={isChangingPassword}
              data-testid="security-change-password-submit"
            >
              {t('settings.security.password.submit')}
            </Button>
          </Box>
        </Stack>
      </form>
    </FormSection>
  );
};
