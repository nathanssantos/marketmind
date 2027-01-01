import { useCallback } from 'react';
import type { RouterOutputs } from '../../services/trpc';
import type { AuthError } from '../../utils/auth';
import { trpc } from '../../utils/trpc';

type AuthOutputs = RouterOutputs['auth'];

export interface PasswordActions {
  requestPasswordReset: (email: string) => Promise<AuthOutputs['requestPasswordReset']>;
  resetPassword: (token: string, password: string) => Promise<AuthOutputs['resetPassword']>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<AuthOutputs['changePassword']>;
  isRequestingReset: boolean;
  isResettingPassword: boolean;
  isChangingPassword: boolean;
  resetError: AuthError;
}

export const usePasswordActions = (): PasswordActions => {
  const { mutateAsync: sendResetRequest, isPending: isRequestingReset } = trpc.auth.requestPasswordReset.useMutation();
  const { mutateAsync: sendReset, isPending: isResettingPassword, error: resetError } = trpc.auth.resetPassword.useMutation();
  const { mutateAsync: sendChange, isPending: isChangingPassword } = trpc.auth.changePassword.useMutation();

  const requestPasswordReset = useCallback<PasswordActions['requestPasswordReset']>(
    (email) => sendResetRequest({ email }),
    [sendResetRequest],
  );
  const resetPassword = useCallback<PasswordActions['resetPassword']>(
    (token, password) => sendReset({ token, password }),
    [sendReset],
  );
  const changePassword = useCallback<PasswordActions['changePassword']>(
    (currentPassword, newPassword) => sendChange({ currentPassword, newPassword }),
    [sendChange],
  );

  return { requestPasswordReset, resetPassword, changePassword, isRequestingReset, isResettingPassword, isChangingPassword, resetError };
};
