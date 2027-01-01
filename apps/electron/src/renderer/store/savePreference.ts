import { usePreferencesStore, type PreferenceCategory } from './preferencesStore';

export const savePreferenceOnceHydrated = (category: PreferenceCategory, key: string, value: unknown): void => {
  const { isHydrated, set } = usePreferencesStore.getState();
  if (isHydrated) set(category, key, value);
};
