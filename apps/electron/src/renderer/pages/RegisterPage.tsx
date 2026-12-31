import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { AuthEmailField } from '../components/Auth/AuthEmailField';
import { AuthForm } from '../components/Auth/AuthForm';
import { AuthFooterLink, AuthLayout } from '../components/Auth/AuthLayout';
import { NewPasswordFields } from '../components/Auth/NewPasswordFields';
import { useBackendAuth } from '../hooks/useBackendAuth';
import { useNewPassword } from '../hooks/useNewPassword';
import { isConflict } from '../utils/auth';

export const RegisterPage = (): ReactElement => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { register, isRegistering, registerError } = useBackendAuth();

  const [email, setEmail] = useState('');
  const newPassword = useNewPassword();

  const createAccount = async (): Promise<void> => {
    if (!newPassword.checkConfirmation()) return;
    try {
      await register(email, newPassword.password);
    } catch {
      return;
    }
    void navigate('/verify-email');
  };

  const refusal = isConflict(registerError) ? t('auth.register.emailInUse') : registerError?.message;

  return (
    <AuthLayout
      title={t('auth.register.title')}
      subtitle={t('auth.register.subtitle')}
      footer={
        <AuthFooterLink
          prefix={t('auth.register.hasAccount')}
          label={t('auth.register.signIn')}
          to="/login"
        />
      }
    >
      <AuthForm
        onSubmit={createAccount}
        errorMessage={newPassword.hasMismatch ? t('auth.register.passwordMismatch') : refusal}
        submitLabel={t('auth.register.submit')}
        isSubmitting={isRegistering}
      >
        <AuthEmailField label={t('auth.register.email')} value={email} onChange={setEmail} />
        <NewPasswordFields
          newPassword={newPassword}
          passwordLabel={t('auth.register.password')}
          confirmationLabel={t('auth.register.confirmPassword')}
        />
      </AuthForm>
    </AuthLayout>
  );
};
