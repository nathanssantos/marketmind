import { PROFILE_CONFIG_KEYS } from '@marketmind/types';
import type { TradingProfileRow, AutoTradingConfig } from '../../db/schema';
import { parseEnabledSetupTypes } from '../../utils/profile-transformers';

export type CooldownSettings = Partial<Pick<TradingProfileRow, 'useCooldown' | 'cooldownMinutes'>>;

type ProfileOnlySettings = CooldownSettings & Partial<Pick<TradingProfileRow, 'useFvgFilter'>>;

export type EffectiveAutoTradingConfig = AutoTradingConfig & ProfileOnlySettings;

const PROFILE_OVERRIDE_KEYS = [
  ...PROFILE_CONFIG_KEYS,
  'enabledSetupTypes',
  'maxPositionSize',
  'maxConcurrentPositions',
] as const satisfies readonly (keyof TradingProfileRow)[];

export const applyProfileOverrides = (
  baseConfig: AutoTradingConfig,
  profile: TradingProfileRow | null | undefined
): EffectiveAutoTradingConfig => {
  if (!profile) return baseConfig;

  const overrides = PROFILE_OVERRIDE_KEYS
    .map((key) => [key, profile[key]] as const)
    .filter(([, value]) => value != null);

  return { ...baseConfig, ...Object.fromEntries(overrides) };
};

export const enabledStrategyIdsOf = ({ config, profile }: {
  config: Pick<AutoTradingConfig, 'enabledSetupTypes'> | null | undefined;
  profile: Pick<TradingProfileRow, 'enabledSetupTypes'> | null | undefined;
}): string[] | undefined => {
  const enabled = (profile ?? config)?.enabledSetupTypes;
  return enabled === undefined ? undefined : parseEnabledSetupTypes(enabled);
};
