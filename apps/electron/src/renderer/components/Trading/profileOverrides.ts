import { PROFILE_CONFIG_KEYS, type TradingProfile } from '@marketmind/types';

export type ProfileOverrides = Record<string, unknown>;

export interface ProfileOverrideActions {
  overrides: ProfileOverrides;
  isActive: (key: string) => boolean;
  setOverride: (key: string, value: unknown) => void;
  clearOverride: (key: string) => void;
  toggleOverride: (key: string, defaultValue: unknown) => (checked: boolean) => void;
  countActive: (keys: string[]) => number;
}

export const extractConfigOverrides = (profile: TradingProfile): ProfileOverrides =>
  Object.fromEntries(
    PROFILE_CONFIG_KEYS.map((key) => [key, profile[key]] as const)
      .filter(([, value]) => value !== null && value !== undefined),
  );

export const numberOverride = (overrides: ProfileOverrides, key: string, fallback: number): number => {
  const value = overrides[key];
  return typeof value === 'number' ? value : fallback;
};

export const textOverride = (overrides: ProfileOverrides, key: string, fallback: string): string => {
  const value = overrides[key];
  return typeof value === 'string' ? value : fallback;
};

export const isOverrideOn = (overrides: ProfileOverrides, key: string): boolean => overrides[key] === true;
