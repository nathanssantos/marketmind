import type { CreateTradingProfileInput, ProfileConfigOverrides, UpdateTradingProfileInput } from '@marketmind/types';
import { PROFILE_CONFIG_KEYS } from '@marketmind/types';
import { getAutoTradeSizeLimit } from '@renderer/utils/autoTradeSizeLimit';
import { useMemo } from 'react';
import { useStrategyList } from './useSetupDetection';

export interface AvailableSetup {
  id: string;
  testedTimeframes: string[] | undefined;
}

export const useAvailableSetups = (): { setups: AvailableSetup[]; isLoading: boolean } => {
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

