import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { AuthAlert } from '../components/Auth/AuthAlert';
import { AuthForm } from '../components/Auth/AuthForm';
import { AuthFooterLink, AuthLayout } from '../components/Auth/AuthLayout';
import { Button, Field, Input } from '../components/ui';
import { useBackendAuth } from '../hooks/useBackendAuth';
import { useResentNotice } from '../hooks/useResentNotice';
import { AUTH_UI, isRateLimited } from '../utils/auth';

interface TwoFactorFormProps {
  userId: string;
  rememberMe?: boolean;
}

const TwoFactorForm = ({ userId, rememberMe }: TwoFactorFormProps): ReactElement => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    verifyTwoFactor,
    resendTwoFactorCode,
    isVerifyingTwoFactor,
    isResendingTwoFactor,
    twoFactorError,
  } = useBackendAuth();

  const [code, setCode] = useState('');
  const { isResent, resend } = useResentNotice(() => resendTwoFactorCode(userId));

  const verify = async (): Promise<void> => {
    try {
      await verifyTwoFactor(userId, code, rememberMe);
    } catch {
      return;
    }
    void navigate('/');
  };

  const refusal = isRateLimited(twoFactorError) ? t('auth.login.rateLimited') : t('auth.twoFactor.invalidCode');

  return (
    <AuthForm
      onSubmit={verify}
      errorMessage={twoFactorError ? refusal : null}
      submitLabel={t('auth.twoFactor.submit')}
      isSubmitting={isVerifyingTwoFactor}
      isSubmitDisabled={code.length !== AUTH_UI.TWO_FACTOR_CODE_LENGTH}
      secondaryAction={
        <Button
          variant="ghost"
          size="sm"
          width="full"
          onClick={() => { void resend(); }}
          loading={isResendingTwoFactor}
        >
          {t('auth.twoFactor.resend')}
        </Button>
      }
    >
      {isResent && <AuthAlert status="success">{t('auth.twoFactor.resent')}</AuthAlert>}

      <Field label={t('auth.twoFactor.code')}>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, AUTH_UI.TWO_FACTOR_CODE_LENGTH))}
          placeholder="000000"
          maxLength={AUTH_UI.TWO_FACTOR_CODE_LENGTH}
          required
          autoFocus
          textAlign="center"
          fontSize="2xl"
          letterSpacing="0.5em"
        />
      </Field>
    </AuthForm>
  );
};

export const TwoFactorPage = (): ReactElement => {
  const { t } = useTranslation();
  const location = useLocation();
  const { userId, rememberMe } = (location.state as { userId?: string; rememberMe?: boolean } | null) ?? {};

  return (
    <AuthLayout
      title={t('auth.twoFactor.title')}
      subtitle={userId ? t('auth.twoFactor.subtitle') : undefined}
      footer={<AuthFooterLink label={t('auth.twoFactor.backToLogin')} to="/login" />}
    >
      {userId
        ? <TwoFactorForm userId={userId} rememberMe={rememberMe} />
        : <AuthAlert status="error">{t('auth.login.invalidCredentials')}</AuthAlert>}
    </AuthLayout>
  );
};
