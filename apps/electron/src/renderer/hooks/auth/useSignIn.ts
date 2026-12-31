import { useCallback } from 'react';
import type { RouterOutputs } from '../../services/trpc';
import type { AuthError } from '../../utils/auth';
import { trpc } from '../../utils/trpc';
import type { ReloadUserAfter } from './useCurrentUser';

type AuthOutputs = RouterOutputs['auth'];

export interface SignIn {
  login: (email: string, password: string, rememberMe?: boolean) => Promise<AuthOutputs['login']>;
  register: (email: string, password: string) => Promise<AuthOutputs['register']>;
  logout: () => Promise<void>;
  verifyTwoFactor: (userId: string, code: string, rememberMe?: boolean) => Promise<AuthOutputs['verifyTwoFactor']>;
  resendTwoFactorCode: (userId: string) => Promise<AuthOutputs['resendTwoFactorCode']>;
  isLoggingIn: boolean;
  isRegistering: boolean;
  isVerifyingTwoFactor: boolean;
  isResendingTwoFactor: boolean;
  loginError: AuthError;
  registerError: AuthError;
  twoFactorError: AuthError;
}

export const useSignIn = (reloadUserAfter: ReloadUserAfter): SignIn => {
  const { mutateAsync: sendLogin, isPending: isLoggingIn, error: loginError } = trpc.auth.login.useMutation();
  const { mutateAsync: sendRegister, isPending: isRegistering, error: registerError } = trpc.auth.register.useMutation();
  const { mutateAsync: sendLogout } = trpc.auth.logout.useMutation();
  const { mutateAsync: sendTwoFactor, isPending: isVerifyingTwoFactor, error: twoFactorError } = trpc.auth.verifyTwoFactor.useMutation();
  const { mutateAsync: sendTwoFactorResend, isPending: isResendingTwoFactor } = trpc.auth.resendTwoFactorCode.useMutation();

  const login = useCallback<SignIn['login']>(async (email, password, rememberMe = false) => {
    const result = await sendLogin({ email, password, rememberMe });
    return result.requiresTwoFactor ? result : reloadUserAfter(Promise.resolve(result));
  }, [sendLogin, reloadUserAfter]);

  const register = useCallback<SignIn['register']>(
    (email, password) => reloadUserAfter(sendRegister({ email, password })),
    [sendRegister, reloadUserAfter],
  );

  const logout = useCallback(async (): Promise<void> => {
    await reloadUserAfter(sendLogout());
  }, [sendLogout, reloadUserAfter]);

  const verifyTwoFactor = useCallback<SignIn['verifyTwoFactor']>(
    (userId, code, rememberMe = false) => reloadUserAfter(sendTwoFactor({ userId, code, rememberMe })),
    [sendTwoFactor, reloadUserAfter],
  );

  const resendTwoFactorCode = useCallback<SignIn['resendTwoFactorCode']>(
    (userId) => sendTwoFactorResend({ userId }),
    [sendTwoFactorResend],
  );

  return {
    login,
    register,
    logout,
    verifyTwoFactor,
    resendTwoFactorCode,
    isLoggingIn,
    isRegistering,
    isVerifyingTwoFactor,
    isResendingTwoFactor,
    loginError,
    registerError,
    twoFactorError,
  };
};
