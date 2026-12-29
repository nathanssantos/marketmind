import { inArray } from 'drizzle-orm';
import { db } from '../db';
import type { AutoTradingConfig, SymbolTrailingStopOverride, TradeExecution } from '../db/schema';
import { autoTradingConfig, symbolTrailingStopOverrides } from '../db/schema';

type SettingsOwner = Pick<TradeExecution, 'walletId' | 'symbol'>;

const symbolKey = ({ walletId, symbol }: SettingsOwner): string => `${walletId}:${symbol}`;

export class TrailingSettings {
  private readonly configByWallet: Map<string, AutoTradingConfig>;
  private readonly overrideBySymbol: Map<string, SymbolTrailingStopOverride>;

  constructor(configs: AutoTradingConfig[], overrides: SymbolTrailingStopOverride[]) {
    this.configByWallet = new Map(configs.map((config) => [config.walletId, config]));
    this.overrideBySymbol = new Map(overrides.map((override) => [symbolKey(override), override]));
  }

  walletConfigOf(execution: TradeExecution): AutoTradingConfig | undefined {
    return this.configByWallet.get(execution.walletId);
  }

  symbolOverrideOf(execution: SettingsOwner): SymbolTrailingStopOverride | undefined {
    return this.overrideBySymbol.get(symbolKey(execution));
  }
}

export const loadTrailingSettings = async (executions: TradeExecution[]): Promise<TrailingSettings> => {
  const walletIds = [...new Set(executions.map((execution) => execution.walletId))];
  if (walletIds.length === 0) return new TrailingSettings([], []);

  const configs = await db.select().from(autoTradingConfig).where(inArray(autoTradingConfig.walletId, walletIds));
  const overrides = await db.select().from(symbolTrailingStopOverrides).where(inArray(symbolTrailingStopOverrides.walletId, walletIds));

  return new TrailingSettings(configs, overrides);
};
