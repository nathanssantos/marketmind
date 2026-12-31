import { useCallback } from 'react';
import type { RouterOutputs } from '../../services/trpc';
import type { AuthError } from '../../utils/auth';
import { trpc } from '../../utils/trpc';
import type { ReloadUserAfter } from './useCurrentUser';

type AuthOutputs = RouterOutputs['auth'];

export interface EmailVerification {
  verifyEmail: (token: string) => Promise<AuthOutputs['verifyEmail']>;
  resendVerificationEmail: () => Promise<AuthOutputs['resendVerificationEmail']>;
  isVerifyingEmail: boolean;
  isResendingVerification: boolean;
  verifyEmailError: AuthError;
}

export const useEmailVerification = (reloadUserAfter: ReloadUserAfter): EmailVerification => {
  const { mutateAsync: sendToken, isPending: isVerifyingEmail, error: verifyEmailError } = trpc.auth.verifyEmail.useMutation();
  const { mutateAsync: sendResend, isPending: isResendingVerification } = trpc.auth.resendVerificationEmail.useMutation();

  const verifyEmail = useCallback<EmailVerification['verifyEmail']>(
    (token) => reloadUserAfter(sendToken({ token })),
    [sendToken, reloadUserAfter],
  );
  const resendVerificationEmail = useCallback<EmailVerification['resendVerificationEmail']>(() => sendResend(), [sendResend]);

  return { verifyEmail, resendVerificationEmail, isVerifyingEmail, isResendingVerification, verifyEmailError };
};
