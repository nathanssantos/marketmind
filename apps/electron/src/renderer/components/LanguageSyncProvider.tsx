import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { changeLanguageLazy } from '../i18n';
import { useSignedInUiPreferences } from '../hooks/useSignedInUiPreferences';

const LANGUAGE_KEY = 'language';
const SUPPORTED_LANGUAGES = ['en', 'pt', 'es', 'fr'];

interface LanguageSyncProviderProps {
  children: ReactNode;
}

export const LanguageSyncProvider = ({ children }: LanguageSyncProviderProps) => {
  const { i18n } = useTranslation();
  const isHydratedRef = useRef(false);

  const { preferences } = useSignedInUiPreferences();

  useEffect(() => {
    if (preferences && !isHydratedRef.current) {
      const savedLanguage = preferences[LANGUAGE_KEY] as string | undefined;
      if (savedLanguage && SUPPORTED_LANGUAGES.includes(savedLanguage) && savedLanguage !== i18n.language) {
        void changeLanguageLazy(savedLanguage);
      }
      isHydratedRef.current = true;
    }
  }, [preferences, i18n]);

  return <>{children}</>;
};
