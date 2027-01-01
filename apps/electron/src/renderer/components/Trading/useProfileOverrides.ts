import { useCallback, useMemo, type Dispatch, type SetStateAction } from 'react';
import { SETTINGS_OF_OVERRIDE } from './profileEditorConstants';
import type { ProfileOverrideActions, ProfileOverrides } from './profileOverrides';

const withoutOverride = (overrides: ProfileOverrides, key: string): ProfileOverrides => {
  const cleared = [key, ...(SETTINGS_OF_OVERRIDE[key] ?? [])];
  return Object.fromEntries(Object.entries(overrides).filter(([name]) => !cleared.includes(name)));
};

export const useProfileOverrides = (
  overrides: ProfileOverrides,
  setOverrides: Dispatch<SetStateAction<ProfileOverrides>>,
): ProfileOverrideActions => {
  const setOverride = useCallback((key: string, value: unknown) => {
    setOverrides((current) => ({ ...current, [key]: value }));
  }, [setOverrides]);

  const clearOverride = useCallback((key: string) => {
    setOverrides((current) => withoutOverride(current, key));
  }, [setOverrides]);

  return useMemo(() => {
    const isActive = (key: string): boolean => overrides[key] !== undefined;
    return {
      overrides,
      isActive,
      setOverride,
      clearOverride,
      toggleOverride: (key, defaultValue) => (checked) => {
        const change = checked ? setOverride : clearOverride;
        change(key, defaultValue);
      },
      countActive: (keys) => keys.filter(isActive).length,
    };
  }, [overrides, setOverride, clearOverride]);
};
