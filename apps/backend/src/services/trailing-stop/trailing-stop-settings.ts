import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import type { AutoTradingConfig, SymbolTrailingStopOverride, TradeExecution, TradingProfileRow } from '../../db/schema';
import { autoTradingConfig, symbolTrailingStopOverrides, tradingProfiles } from '../../db/schema';
import { applyProfileOverrides } from '../auto-trading/profile-applicator';

type SettingsOwner = Pick<TradeExecution, 'walletId' | 'symbol'>;

const symbolKey = ({ walletId, symbol }: SettingsOwner): string => `${walletId}:${symbol}`;

export class TrailingSettings {
  private readonly configByWallet: Map<string, AutoTradingConfig>;
  private readonly overrideBySymbol: Map<string, SymbolTrailingStopOverride>;
  private readonly profileById: Map<string, TradingProfileRow>;

  constructor(configs: AutoTradingConfig[], overrides: SymbolTrailingStopOverride[], profiles: TradingProfileRow[] = []) {
    this.configByWallet = new Map(configs.map((config) => [config.walletId, config]));
    this.overrideBySymbol = new Map(overrides.map((override) => [symbolKey(override), override]));
    this.profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  }

  configOf({ walletId, profileId }: TradeExecution): AutoTradingConfig | undefined {
    const walletConfig = this.configByWallet.get(walletId);
    return walletConfig && applyProfileOverrides(walletConfig, profileId ? this.profileById.get(profileId) : undefined);
  }

  symbolOverrideOf(execution: SettingsOwner): SymbolTrailingStopOverride | undefined {
    return this.overrideBySymbol.get(symbolKey(execution));
  }
}

export const loadTrailingSettings = async (executions: TradeExecution[]): Promise<TrailingSettings> => {
  const walletIds = [...new Set(executions.map((execution) => execution.walletId))];
  if (walletIds.length === 0) return new TrailingSettings([], []);

  const profileIds = [...new Set(executions.flatMap(({ profileId }) => profileId ?? []))];
  const [configs, overrides, profiles] = await Promise.all([
    db.select().from(autoTradingConfig).where(inArray(autoTradingConfig.walletId, walletIds)),
    db.select().from(symbolTrailingStopOverrides).where(inArray(symbolTrailingStopOverrides.walletId, walletIds)),
    profileIds.length > 0 ? db.select().from(tradingProfiles).where(inArray(tradingProfiles.id, profileIds)) : [],
  ]);

  return new TrailingSettings(configs, overrides, profiles);
};
