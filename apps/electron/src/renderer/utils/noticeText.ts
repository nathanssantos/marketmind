import type { NoticeTranslation } from '@marketmind/types';
import type { TFunction } from 'i18next';

interface NoticeText {
  title: string;
  message: string;
}

export const noticeText = (
  t: TFunction,
  translation: NoticeTranslation | undefined,
  untranslated: NoticeText,
): NoticeText => {
  if (!translation) return untranslated;
  const { key, params } = translation;
  return {
    title: t(`notices.${key}.title`, { ...params, defaultValue: untranslated.title }),
    message: t(`notices.${key}.message`, { ...params, defaultValue: untranslated.message }),
  };
};
