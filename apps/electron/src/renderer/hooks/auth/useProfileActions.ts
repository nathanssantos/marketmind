import { useCallback } from 'react';
import type { RouterOutputs, SendMutation } from '../../services/trpc';
import { trpc } from '../../utils/trpc';
import type { ReloadUserAfter } from './useCurrentUser';

type AuthOutputs = RouterOutputs['auth'];

export interface ProfileActions {
  updateProfile: SendMutation<'auth', 'updateProfile'>;
  uploadAvatar: (data: string, mimeType: string) => Promise<AuthOutputs['uploadAvatar']>;
  deleteAvatar: () => Promise<AuthOutputs['deleteAvatar']>;
  toggleTwoFactor: (enabled: boolean) => Promise<AuthOutputs['toggleTwoFactor']>;
  isUpdatingProfile: boolean;
  isUploadingAvatar: boolean;
  isDeletingAvatar: boolean;
  isTogglingTwoFactor: boolean;
}

export const useProfileActions = (reloadUserAfter: ReloadUserAfter): ProfileActions => {
  const { mutateAsync: sendProfile, isPending: isUpdatingProfile } = trpc.auth.updateProfile.useMutation();
  const { mutateAsync: sendAvatar, isPending: isUploadingAvatar } = trpc.auth.uploadAvatar.useMutation();
  const { mutateAsync: sendAvatarRemoval, isPending: isDeletingAvatar } = trpc.auth.deleteAvatar.useMutation();
  const { mutateAsync: sendTwoFactorChoice, isPending: isTogglingTwoFactor } = trpc.auth.toggleTwoFactor.useMutation();

  const updateProfile = useCallback<ProfileActions['updateProfile']>(
    (input) => reloadUserAfter(sendProfile(input)),
    [sendProfile, reloadUserAfter],
  );
  const uploadAvatar = useCallback<ProfileActions['uploadAvatar']>(
    (data, mimeType) => reloadUserAfter(sendAvatar({ data, mimeType })),
    [sendAvatar, reloadUserAfter],
  );
  const deleteAvatar = useCallback<ProfileActions['deleteAvatar']>(
    () => reloadUserAfter(sendAvatarRemoval()),
    [sendAvatarRemoval, reloadUserAfter],
  );
  const toggleTwoFactor = useCallback<ProfileActions['toggleTwoFactor']>(
    (enabled) => reloadUserAfter(sendTwoFactorChoice({ enabled })),
    [sendTwoFactorChoice, reloadUserAfter],
  );

  return {
    updateProfile,
    uploadAvatar,
    deleteAvatar,
    toggleTwoFactor,
    isUpdatingProfile,
    isUploadingAvatar,
    isDeletingAvatar,
    isTogglingTwoFactor,
  };
};
