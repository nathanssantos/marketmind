import { Flex, Spinner, Text, VStack } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { AuthAlert } from '../components/Auth/AuthAlert';
import { AuthFooterLink, AuthLayout } from '../components/Auth/AuthLayout';
import { Button } from '../components/ui';
import { useBackendAuth } from '../hooks/useBackendAuth';
import { useResentNotice } from '../hooks/useResentNotice';
import { AUTH_UI } from '../utils/auth';

export const VerifyEmailPage = (): ReactElement => {
  const { t } = useTranslation();
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const {
    currentUser,
    verifyEmail,
    resendVerificationEmail,
    isVerifyingEmail,
    isResendingVerification,
    verifyEmailError,
  } = useBackendAuth();

  const { isResent, resend } = useResentNotice(resendVerificationEmail);
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (!token) return;
    verifyEmail(token)
      .then(() => setVerified(true))
      .catch(() => undefined);
  }, [token, verifyEmail]);

  useEffect(() => {
    if (!verified) return;
    const timer = setTimeout(() => { void navigate('/'); }, AUTH_UI.FEEDBACK_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [verified, navigate]);

  const backToLogin = (
    <AuthFooterLink label={t('auth.resetPassword.backToLogin')} to="/login" />
  );

  if (token && isVerifyingEmail) {
    return (
      <AuthLayout title={t('auth.verifyEmail.title')}>
        <Flex justify="center" align="center" py={MM.spinner.panel.py}>
          <Spinner size={MM.spinner.panel.size} />
        </Flex>
      </AuthLayout>
    );
  }

  if (verified || currentUser?.emailVerified) {
    return (
      <AuthLayout title={t('auth.verifyEmail.successTitle')}>
        <AuthAlert status="success">{t('auth.verifyEmail.successMessage')}</AuthAlert>
      </AuthLayout>
    );
  }

  if (token && verifyEmailError) {
    return (
      <AuthLayout title={t('auth.verifyEmail.title')} footer={backToLogin}>
        <AuthAlert status="error">{t('auth.verifyEmail.invalidToken')}</AuthAlert>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t('auth.verifyEmail.title')} subtitle={t('auth.verifyEmail.subtitle')}>
      <VStack gap={4} align="stretch">
        <Text fontSize="sm" color="fg.muted" textAlign="center">
          {t('auth.verifyEmail.checkInbox')}
        </Text>

        {isResent && (
          <AuthAlert status="success">{t('auth.verifyEmail.resent')}</AuthAlert>
        )}

        <Button
          variant="outline"
          width="full"
          onClick={() => { void resend(); }}
          loading={isResendingVerification}
        >
          {t('auth.verifyEmail.resend')}
        </Button>

        <Button
          variant="ghost"
          width="full"
          onClick={() => { void navigate('/'); }}
        >
          {t('auth.verifyEmail.continueWithout')}
        </Button>
      </VStack>
    </AuthLayout>
  );
};
