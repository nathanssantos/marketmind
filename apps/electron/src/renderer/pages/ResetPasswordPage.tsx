import { Spinner, VStack } from '@chakra-ui/react';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { AuthAlert } from '../components/Auth/AuthAlert';
import { AuthForm } from '../components/Auth/AuthForm';
import { AuthFooterLink, AuthLayout } from '../components/Auth/AuthLayout';
import { NewPasswordFields } from '../components/Auth/NewPasswordFields';
import { useBackendAuth } from '../hooks/useBackendAuth';
import { useNewPassword } from '../hooks/useNewPassword';
import { AUTH_UI } from '../utils/auth';
import { trpc } from '../utils/trpc';

export const ResetPasswordPage = (): ReactElement => {
  const { t } = useTranslation();
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { resetPassword, isResettingPassword, resetError } = useBackendAuth();

  const { data: tokenStatus, isLoading: isValidating } = trpc.auth.validateResetToken.useQuery(
    { token: token ?? '' },
    { enabled: !!token, retry: false }
  );

  const newPassword = useNewPassword();
  const [isChanged, setIsChanged] = useState(false);

  useEffect(() => {
    if (!isChanged) return;
    const timer = setTimeout(() => { void navigate('/login'); }, AUTH_UI.FEEDBACK_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isChanged, navigate]);

  if (isValidating) {
    return (
      <AuthLayout title={t('auth.resetPassword.title')}>
        <VStack py={8}><Spinner size="lg" /></VStack>
      </AuthLayout>
    );
  }

  const backToLogin = <AuthFooterLink label={t('auth.resetPassword.backToLogin')} to="/login" />;

  if (!token || !tokenStatus?.valid) {
    return (
      <AuthLayout
        title={t('auth.resetPassword.title')}
        footer={
          <VStack gap={2}>
            <AuthFooterLink label={t('auth.resetPassword.requestNew')} to="/forgot-password" />
            {backToLogin}
          </VStack>
        }
      >
        <AuthAlert status="error">{t('auth.resetPassword.invalidToken')}</AuthAlert>
      </AuthLayout>
    );
  }

  if (isChanged) {
    return (
      <AuthLayout title={t('auth.resetPassword.successTitle')}>
        <AuthAlert status="success">{t('auth.resetPassword.successMessage')}</AuthAlert>
      </AuthLayout>
    );
  }

  const changePassword = async (): Promise<void> => {
    if (!newPassword.checkConfirmation()) return;
    try {
      await resetPassword(token, newPassword.password);
    } catch {
      return;
    }
    setIsChanged(true);
  };

  return (
    <AuthLayout
      title={t('auth.resetPassword.title')}
      subtitle={t('auth.resetPassword.subtitle')}
      footer={backToLogin}
    >
      <AuthForm
        onSubmit={changePassword}
        errorMessage={newPassword.hasMismatch ? t('auth.register.passwordMismatch') : resetError?.message}
        submitLabel={t('auth.resetPassword.submit')}
        isSubmitting={isResettingPassword}
      >
        <NewPasswordFields
          newPassword={newPassword}
          passwordLabel={t('auth.resetPassword.newPassword')}
          confirmationLabel={t('auth.resetPassword.confirmPassword')}
          autoFocus
        />
      </AuthForm>
    </AuthLayout>
  );
};
