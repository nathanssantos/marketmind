import type { CreateTradingProfileInput, ProfileConfigOverrides, TradingProfile, UpdateTradingProfileInput } from '@marketmind/types';
import { PROFILE_CONFIG_KEYS } from '@marketmind/types';
import { getAutoTradeSizeLimit } from '@renderer/utils/autoTradeSizeLimit';
import { useMemo } from 'react';
import { useStrategyList } from './useSetupDetection';

export interface AvailableSetup {
  id: string;
  testedTimeframes: string[] | undefined;
}

export const useAvailableSetups = () => {
  const { data: strategies, isLoading } = useStrategyList({ excludeStatuses: ['deprecated'] });

  const setups = useMemo<AvailableSetup[]>(() => {
    return (strategies ?? [])
      .filter((strategy) => strategy.enabled)
      .map(({ id, testedTimeframes }) => ({ id, testedTimeframes }));
  }, [strategies]);

  return { setups, isLoading };
};

export interface ProfileEditorState {
  name: string;
  description: string;
  enabledSetupTypes: string[];
  maxPositionSize: number | undefined;
  maxConcurrentPositions: number | undefined;
  isDefault: boolean;
  overridePositionSize: boolean;
  overrideConcurrentPositions: boolean;
  configOverrides: Record<string, unknown>;
}

const extractConfigOverrides = (profile: TradingProfile): Record<string, unknown> => {
  const overrides: Record<string, unknown> = {};
  for (const key of PROFILE_CONFIG_KEYS) {
    const value = profile[key];
    if (value !== null && value !== undefined) {
      overrides[key] = value;
    }
  }
  return overrides;
};

export const getInitialState = (profile: TradingProfile | null): ProfileEditorState => {
  if (profile) {
    return {
      name: profile.name,
      description: profile.description ?? '',
      enabledSetupTypes: profile.enabledSetupTypes,
      maxPositionSize: profile.maxPositionSize ?? undefined,
      maxConcurrentPositions: profile.maxConcurrentPositions ?? undefined,
      isDefault: profile.isDefault,
      overridePositionSize: profile.maxPositionSize !== null && profile.maxPositionSize !== undefined,
      overrideConcurrentPositions: profile.maxConcurrentPositions !== null && profile.maxConcurrentPositions !== undefined,
      configOverrides: extractConfigOverrides(profile),
    };
  }
  return {
    name: '',
    description: '',
    enabledSetupTypes: [],
    maxPositionSize: undefined,
    maxConcurrentPositions: undefined,
    isDefault: false,
    overridePositionSize: false,
    overrideConcurrentPositions: false,
    configOverrides: {},
  };
};


export const toggleSetup = (currentSetups: string[], setupId: string): string[] => {
  return currentSetups.includes(setupId)
    ? currentSetups.filter((id) => id !== setupId)
    : [...currentSetups, setupId];
};

export const canSubmitProfile = (state: ProfileEditorState, isSubmitting: boolean): boolean => {
  return state.name.trim().length > 0 && state.enabledSetupTypes.length > 0 && !isSubmitting;
};

const withinSizeLimit = ({ configOverrides, overridePositionSize, maxPositionSize }: ProfileEditorState): Record<string, unknown> => {
  const { positionSizePercent } = configOverrides;
  if (!overridePositionSize || typeof positionSizePercent !== 'number') return configOverrides;
  return { ...configOverrides, positionSizePercent: Math.min(positionSizePercent, getAutoTradeSizeLimit(maxPositionSize)) };
};

export const buildCreateInput = (state: ProfileEditorState): CreateTradingProfileInput => ({
  name: state.name.trim() || undefined,
  description: state.description.trim() || undefined,
  enabledSetupTypes: state.enabledSetupTypes.length > 0 ? state.enabledSetupTypes : undefined,
  maxPositionSize: state.overridePositionSize ? state.maxPositionSize : undefined,
  maxConcurrentPositions: state.overrideConcurrentPositions ? state.maxConcurrentPositions : undefined,
  isDefault: state.isDefault,
  ...(withinSizeLimit(state) as Partial<ProfileConfigOverrides>),
});

export const buildUpdateInput = (state: ProfileEditorState): UpdateTradingProfileInput => {
  const overrides = withinSizeLimit(state);
  const nulledOverrides = Object.fromEntries(PROFILE_CONFIG_KEYS.map((key) => [key, overrides[key] ?? null]));
  return {
    name: state.name.trim(),
    description: state.description.trim() || undefined,
    enabledSetupTypes: state.enabledSetupTypes,
    maxPositionSize: state.overridePositionSize ? state.maxPositionSize ?? null : null,
    maxConcurrentPositions: state.overrideConcurrentPositions ? state.maxConcurrentPositions ?? null : null,
    isDefault: state.isDefault,
    ...(nulledOverrides as Partial<ProfileConfigOverrides>),
  };
};


