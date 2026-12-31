import { useCurrentUser, type CurrentUser } from './auth/useCurrentUser';
import { useEmailVerification, type EmailVerification } from './auth/useEmailVerification';
import { usePasswordActions, type PasswordActions } from './auth/usePasswordActions';
import { useProfileActions, type ProfileActions } from './auth/useProfileActions';
import { useSignIn, type SignIn } from './auth/useSignIn';

export interface BackendAuth
  extends Pick<CurrentUser, 'currentUser' | 'isLoading'>, SignIn, PasswordActions, EmailVerification, ProfileActions {
  isAuthenticated: boolean;
}

export const useBackendAuth = (): BackendAuth => {
  const { currentUser, isLoading, reloadUserAfter } = useCurrentUser();

  return {
    currentUser,
    isLoading,
    isAuthenticated: !!currentUser,
    ...useSignIn(reloadUserAfter),
    ...usePasswordActions(),
    ...useEmailVerification(reloadUserAfter),
    ...useProfileActions(reloadUserAfter),
  };
};
