import type { TimeInterval } from '@marketmind/types';
import { WALLET_TRAILING_DEFAULTS } from '@renderer/constants/defaults';
import type { RouterOutputs } from '@renderer/services/trpc';

type SymbolConfig = RouterOutputs['trading']['getSymbolTrailingConfig'];
type WalletConfig = RouterOutputs['autoTrading']['getConfig'];

const DEFAULT_INDICATOR_INTERVAL = '30m';

export interface TrailingStopValues {
  trailingActivationPercentLong: number;
  trailingActivationPercentShort: number;
  trailingDistancePercentLong: number;
  trailingDistancePercentShort: number;
  useAdaptiveTrailing: boolean;
  trailingDistanceMode: 'auto' | 'fixed';
  trailingStopOffsetPercent: number;
  activationModeLong: 'auto' | 'manual';
  activationModeShort: 'auto' | 'manual';
  manualTrailingActivatedLong: boolean;
  manualTrailingActivatedShort: boolean;
  indicatorInterval: TimeInterval;
}

const firstStoredRatio = (stored: (string | null | undefined)[], fallback: number): number => {
  const ratio = stored.find(Boolean);
  return ratio ? parseFloat(ratio) : fallback;
};

export const resolveTrailingStopValues = (symbolConfig: SymbolConfig | undefined, wallet: WalletConfig | undefined): TrailingStopValues => {
  const own = symbolConfig?.useIndividualConfig ? symbolConfig : null;

  return {
    trailingActivationPercentLong: firstStoredRatio(
      [own?.trailingActivationPercentLong, wallet?.trailingActivationPercentLong],
      WALLET_TRAILING_DEFAULTS.activationLong,
    ),
    trailingActivationPercentShort: firstStoredRatio(
      [own?.trailingActivationPercentShort, wallet?.trailingActivationPercentShort],
      WALLET_TRAILING_DEFAULTS.activationShort,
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
    trailingDistanceMode: own?.trailingDistanceMode ?? wallet?.trailingDistanceMode ?? 'fixed',
    trailingStopOffsetPercent: firstStoredRatio(
      [own?.trailingStopOffsetPercent, wallet?.trailingStopOffsetPercent],
      WALLET_TRAILING_DEFAULTS.stopOffset,
    ),
    activationModeLong: own?.trailingActivationModeLong ?? wallet?.trailingActivationModeLong ?? 'auto',
    activationModeShort: own?.trailingActivationModeShort ?? wallet?.trailingActivationModeShort ?? 'auto',
    manualTrailingActivatedLong: own?.manualTrailingActivatedLong ?? false,
    manualTrailingActivatedShort: own?.manualTrailingActivatedShort ?? false,
    indicatorInterval: (own?.indicatorInterval ?? wallet?.trailingStopIndicatorInterval ?? DEFAULT_INDICATOR_INTERVAL) as TimeInterval,
  };
};
