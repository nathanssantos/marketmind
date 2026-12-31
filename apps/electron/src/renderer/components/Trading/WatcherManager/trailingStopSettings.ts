import type { TimeInterval } from '@marketmind/types';
import { WALLET_TRAILING_DEFAULTS } from '@renderer/constants/defaults';
import type { RouterOutputs } from '@renderer/services/trpc';

type SymbolConfig = RouterOutputs['trading']['getSymbolTrailingConfig'];
type WalletConfig = RouterOutputs['autoTrading']['getConfig'];

const DEFAULT_INDICATOR_INTERVAL = '30m';

export type ActivationMode = 'auto' | 'manual';
type DistanceMode = 'auto' | 'fixed';

export interface TrailingStopSettings {
  trailingStopEnabled: boolean;
  indicatorInterval: TimeInterval | null;
  trailingActivationModeLong: ActivationMode;
  trailingActivationModeShort: ActivationMode;
  trailingActivationPercentLong: number;
  trailingActivationPercentShort: number;
  trailingDistanceMode: DistanceMode;
  trailingStopOffsetPercent: number;
  trailingDistancePercentLong: number;
  trailingDistancePercentShort: number;
  useAdaptiveTrailing: boolean;
}

export type TrailingStopSettingChange = <Field extends keyof TrailingStopSettings>(
  field: Field,
  value: TrailingStopSettings[Field],
) => void;

const firstStoredRatio = (stored: (string | null | undefined)[], fallback: number): number => {
  const ratio = stored.find(Boolean);
  return ratio ? parseFloat(ratio) : fallback;
};

export const symbolTrailingSettings = (
  symbolConfig: SymbolConfig | undefined,
  wallet: WalletConfig | undefined,
): Omit<TrailingStopSettings, 'trailingStopEnabled'> => {
  const own = symbolConfig?.useIndividualConfig ? symbolConfig : null;

  return {
    indicatorInterval: (own?.indicatorInterval ?? wallet?.trailingStopIndicatorInterval ?? DEFAULT_INDICATOR_INTERVAL) as TimeInterval,
    trailingActivationModeLong: own?.trailingActivationModeLong ?? wallet?.trailingActivationModeLong ?? 'auto',
    trailingActivationModeShort: own?.trailingActivationModeShort ?? wallet?.trailingActivationModeShort ?? 'auto',
    trailingActivationPercentLong: firstStoredRatio(
      [own?.trailingActivationPercentLong, wallet?.trailingActivationPercentLong],
      WALLET_TRAILING_DEFAULTS.activationLong,
    ),
    trailingActivationPercentShort: firstStoredRatio(
      [own?.trailingActivationPercentShort, wallet?.trailingActivationPercentShort],
      WALLET_TRAILING_DEFAULTS.activationShort,
    ),
    trailingDistanceMode: own?.trailingDistanceMode ?? wallet?.trailingDistanceMode ?? 'fixed',
    trailingStopOffsetPercent: firstStoredRatio(
      [own?.trailingStopOffsetPercent, wallet?.trailingStopOffsetPercent],
      WALLET_TRAILING_DEFAULTS.stopOffset,
    ),
    trailingDistancePercentLong: firstStoredRatio(
      [own?.trailingDistancePercentLong, wallet?.trailingDistancePercentLong],
      WALLET_TRAILING_DEFAULTS.distanceLong,
    ),
    trailingDistancePercentShort: firstStoredRatio(
      [own?.trailingDistancePercentShort, wallet?.trailingDistancePercentShort],
      WALLET_TRAILING_DEFAULTS.distanceShort,
    ),
    useAdaptiveTrailing: own?.useAdaptiveTrailing ?? wallet?.useAdaptiveTrailing ?? true,
  };
};

export const walletTrailingSettings = (wallet: WalletConfig | undefined): TrailingStopSettings => ({
  ...symbolTrailingSettings(undefined, wallet),
  trailingStopEnabled: wallet?.trailingStopEnabled ?? true,
  indicatorInterval: (wallet?.trailingStopIndicatorInterval ?? null) as TimeInterval | null,
});

export const storedTrailingValue = (value: TrailingStopSettings[keyof TrailingStopSettings]): string | boolean | null =>
  (typeof value === 'number' ? value.toString() : value);
