import type { TradingProfile } from '@marketmind/types';
import { executionTrails, resolveTrailingActivationPrice } from '@marketmind/utils';
import type { SymbolTrailingConfig, WalletTrailingConfig } from '@marketmind/utils';
import type { BackendExecution, TrailingStopLine } from './orderLineTypes';

export type ProfileTrailingConfig = Pick<
  TradingProfile,
  'id' | 'trailingStopEnabled' | 'trailingActivationPercentLong' | 'trailingActivationPercentShort' | 'trailingActivationModeLong' | 'trailingActivationModeShort'
>;

export interface ResolveTrailingStopLinesParams {
  executions: BackendExecution[];
  symbolConfig: SymbolTrailingConfig | null | undefined;
  walletConfig: WalletTrailingConfig | null | undefined;
  profiles?: ProfileTrailingConfig[];
}

const withProfile = (walletConfig: WalletTrailingConfig, profile: ProfileTrailingConfig): WalletTrailingConfig => ({
  trailingStopEnabled: profile.trailingStopEnabled ?? walletConfig.trailingStopEnabled,
  trailingActivationPercentLong: profile.trailingActivationPercentLong?.toString() ?? walletConfig.trailingActivationPercentLong,
  trailingActivationPercentShort: profile.trailingActivationPercentShort?.toString() ?? walletConfig.trailingActivationPercentShort,
  trailingActivationModeLong: profile.trailingActivationModeLong ?? walletConfig.trailingActivationModeLong,
  trailingActivationModeShort: profile.trailingActivationModeShort ?? walletConfig.trailingActivationModeShort,
});

const beforeTrailingStarted = (symbolConfig: SymbolTrailingConfig | null | undefined): SymbolTrailingConfig | null | undefined =>
  symbolConfig ? { ...symbolConfig, manualTrailingActivatedLong: false, manualTrailingActivatedShort: false } : symbolConfig;

const trailingStopLineOf = (
  execution: BackendExecution,
  symbolConfig: SymbolTrailingConfig | null | undefined,
  walletConfig: WalletTrailingConfig | null | undefined,
): TrailingStopLine | null => {
  if (execution.status !== 'open' || !executionTrails({ execution, symbolConfig, walletConfig })) return null;

  const { side, setupType, takeProfit, fibonacciProjection } = execution;
  const entryPrice = parseFloat(execution.entryPrice);
  const activationPrice = resolveTrailingActivationPrice({
    execution: {
      setupType,
      side,
      entryPrice,
      takeProfit: takeProfit ? parseFloat(takeProfit) : null,
      fibonacciProjection: fibonacciProjection ?? null,
    },
    symbolConfig: beforeTrailingStarted(symbolConfig),
    walletConfig,
  });
  return { side, entryPrice, activationPrice };
};

const isSameLevel = (line: TrailingStopLine, other: TrailingStopLine): boolean =>
  line.side === other.side && line.activationPrice === other.activationPrice;

export const resolveTrailingStopLines = ({ executions, symbolConfig, walletConfig: ownWalletConfig, profiles = [] }: ResolveTrailingStopLinesParams): TrailingStopLine[] => {
  const lines: TrailingStopLine[] = [];

  for (const execution of executions) {
    const profile = profiles.find(({ id }) => id === execution.profileId);
    const walletConfig = ownWalletConfig && profile ? withProfile(ownWalletConfig, profile) : ownWalletConfig;
    const line = trailingStopLineOf(execution, symbolConfig, walletConfig);
    if (line && !lines.some((other) => isSameLevel(line, other))) lines.push(line);
  }

  const linesAtALevel = lines.filter(({ activationPrice }) => activationPrice !== null);
  const areConfigsLoaded = symbolConfig !== undefined && ownWalletConfig !== undefined;
  if (!areConfigsLoaded) return linesAtALevel;

  const sidesAtALevel = new Set(linesAtALevel.map(({ side }) => side));
  return [...linesAtALevel, ...lines.filter(({ side, activationPrice }) => activationPrice === null && !sidesAtALevel.has(side))];
};
