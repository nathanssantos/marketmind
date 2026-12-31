import { useAvatarImage } from '@renderer/hooks/useAvatarImage';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useToast } from '@renderer/hooks/useToast';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AVATAR_MAX_KB, avatarFileProblem, fileToBase64 } from './avatarFile';

interface AvatarEditor {
  hasAvatar: boolean;
  avatarSrc: string | null;
  color: string | null;
  isUploading: boolean;
  isDeleting: boolean;
  pickColor: (color: string) => Promise<void>;
  upload: (file: File) => Promise<void>;
  remove: () => Promise<void>;
}

export const useAvatarEditor = (): AvatarEditor => {
  const { t } = useTranslation();
  const { currentUser, updateProfile, uploadAvatar, isUploadingAvatar, deleteAvatar, isDeletingAvatar } = useBackendAuth();
  const { success: toastSuccess, error: toastError } = useToast();
  const report = useReportedAction();
  const { avatarSrc, refetchAvatar } = useAvatarImage(currentUser?.hasAvatar);
  const savedColor = currentUser?.avatarColor ?? null;
  const [color, setColor] = useState(savedColor);

  useEffect(() => {
    setColor(savedColor);
  }, [savedColor]);

  const pickColor = async (picked: string): Promise<void> => {
    setColor(picked);
    await report(async () => {
      try {
        await updateProfile({ avatarColor: picked });
      } catch (error) {
        setColor(savedColor);
        throw error;
      }
    }, t('settings.account.errors.saveFailed'));
  };

  const upload = async (file: File): Promise<void> => {
    const problem = avatarFileProblem(file);
    if (problem) {
      toastError(t(`settings.account.errors.${problem}`, { maxKb: AVATAR_MAX_KB }));
      return;
    }
    await report(async () => {
      await uploadAvatar(await fileToBase64(file), file.type);
      await refetchAvatar();
      toastSuccess(t('settings.account.avatar.uploadSuccess'));
    }, t('settings.account.errors.uploadFailed'));
  };

  const remove = (): Promise<void> => report(async () => {
    await deleteAvatar();
    await refetchAvatar();
    toastSuccess(t('settings.account.avatar.deleteSuccess'));
  }, t('settings.account.errors.deleteFailed'));

  return {
    hasAvatar: !!currentUser?.hasAvatar,
    avatarSrc,
    color,
    isUploading: isUploadingAvatar,
    isDeleting: isDeletingAvatar,
    pickColor,
    upload,
    remove,
  };
};
