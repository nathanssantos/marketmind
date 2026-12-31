import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { AuthAlert } from '../components/Auth/AuthAlert';
import { AuthEmailField } from '../components/Auth/AuthEmailField';
import { AuthForm } from '../components/Auth/AuthForm';
import { AuthFooterLink, AuthLayout } from '../components/Auth/AuthLayout';
import { useBackendAuth } from '../hooks/useBackendAuth';

export const ForgotPasswordPage = (): ReactElement => {
  const { t } = useTranslation();
  const { requestPasswordReset, isRequestingReset } = useBackendAuth();

  const [email, setEmail] = useState('');
  const [isRequested, setIsRequested] = useState(false);

  const requestWithoutTellingIfTheEmailExists = async (): Promise<void> => {
    await requestPasswordReset(email).catch(() => undefined);
    setIsRequested(true);
  };

  const backToLogin = (
    <AuthFooterLink label={t('auth.forgotPassword.backToLogin')} to="/login" />
  );

  if (isRequested) {
    return (
      <AuthLayout title={t('auth.forgotPassword.successTitle')} footer={backToLogin}>
        <AuthAlert status="success">{t('auth.forgotPassword.successMessage')}</AuthAlert>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t('auth.forgotPassword.title')}
      subtitle={t('auth.forgotPassword.subtitle')}
      footer={backToLogin}
    >
      <AuthForm
        onSubmit={requestWithoutTellingIfTheEmailExists}
        submitLabel={t('auth.forgotPassword.submit')}
        isSubmitting={isRequestingReset}
      >
        <AuthEmailField label={t('auth.forgotPassword.email')} value={email} onChange={setEmail} />
      </AuthForm>
    </AuthLayout>
  );
};
