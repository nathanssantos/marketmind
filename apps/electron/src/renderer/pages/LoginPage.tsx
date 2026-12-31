import { HStack, Text } from '@chakra-ui/react';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { AuthEmailField } from '../components/Auth/AuthEmailField';
import { AuthForm } from '../components/Auth/AuthForm';
import { AuthFooterLink, AuthLayout } from '../components/Auth/AuthLayout';
import { Checkbox, Field, Link, PasswordInput } from '../components/ui';
import { useBackendAuth } from '../hooks/useBackendAuth';
import { useToast } from '../hooks/useToast';
import { isRateLimited } from '../utils/auth';

export const LoginPage = (): ReactElement => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login, isLoggingIn, loginError } = useBackendAuth();
  const { warning } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);

  const enter = async (): Promise<void> => {
    const result = await login(email, password, rememberMe);
    if (result.requiresTwoFactor) {
      void navigate('/two-factor', { state: { userId: result.userId, rememberMe } });
      return;
    }
    if ('passwordPolicyViolated' in result && result.passwordPolicyViolated) {
      warning(t('auth.passwordPolicy.softNudge.title'), t('auth.passwordPolicy.softNudge.body'));
    }
    void navigate('/');
  };

  const refusal = isRateLimited(loginError) ? t('auth.login.rateLimited') : t('auth.login.invalidCredentials');

  return (
    <AuthLayout
      title={t('auth.login.title')}
      subtitle={t('auth.login.subtitle')}
      footer={
        <AuthFooterLink
          prefix={t('auth.login.noAccount')}
          label={t('auth.login.createAccount')}
          to="/register"
        />
      }
    >
      <AuthForm
        onSubmit={() => enter().catch(() => undefined)}
        errorMessage={loginError ? refusal : null}
        submitLabel={t('auth.login.submit')}
        isSubmitting={isLoggingIn}
      >
        <AuthEmailField label={t('auth.login.email')} value={email} onChange={setEmail} />

        <Field label={t('auth.login.password')}>
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>

        <HStack justify="space-between">
          <Checkbox checked={rememberMe} onCheckedChange={setRememberMe}>
            <Text fontSize="sm">{t('auth.login.rememberMe')}</Text>
          </Checkbox>
          <Link asChild fontSize="sm" colorPalette="blue">
            <RouterLink to="/forgot-password">{t('auth.login.forgotPassword')}</RouterLink>
          </Link>
        </HStack>
      </AuthForm>
    </AuthLayout>
  );
};
