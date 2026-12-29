import type { MarketType } from '@marketmind/types';
import { isOpenedByHand } from '@marketmind/utils';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import type { AutoTradingConfig, SymbolTrailingStopOverride, TradeExecution, TradingProfileRow } from '../db/schema';
import { activeWatchers, autoTradingConfig, symbolTrailingStopOverrides, tradingProfiles } from '../db/schema';
import { applyProfileOverrides } from './profile-applicator';

type SettingsOwner = Pick<TradeExecution, 'walletId' | 'symbol'>;

interface WatchedMarket extends SettingsOwner {
  interval: string;
  marketType: MarketType;
}

interface WatcherProfile extends WatchedMarket {
  profile: TradingProfileRow;
}

const symbolKey = ({ walletId, symbol }: SettingsOwner): string => `${walletId}:${symbol}`;

const watchedMarketKey = ({ walletId, symbol, interval, marketType }: WatchedMarket): string =>
  [walletId, symbol, interval, marketType].join(':');

export class TrailingSettings {
  private readonly configByWallet: Map<string, AutoTradingConfig>;
  private readonly overrideBySymbol: Map<string, SymbolTrailingStopOverride>;
  private readonly profileByWatchedMarket: Map<string, TradingProfileRow>;

  constructor(configs: AutoTradingConfig[], overrides: SymbolTrailingStopOverride[], watcherProfiles: WatcherProfile[] = []) {
    this.configByWallet = new Map(configs.map((config) => [config.walletId, config]));
    this.overrideBySymbol = new Map(overrides.map((override) => [symbolKey(override), override]));
    this.profileByWatchedMarket = new Map(watcherProfiles.map((watcher) => [watchedMarketKey(watcher), watcher.profile]));
  }

  configOf(execution: TradeExecution): AutoTradingConfig | undefined {
    const walletConfig = this.configByWallet.get(execution.walletId);
    return walletConfig && applyProfileOverrides(walletConfig, this.profileOf(execution));
  }

  symbolOverrideOf(execution: SettingsOwner): SymbolTrailingStopOverride | undefined {
    return this.overrideBySymbol.get(symbolKey(execution));
  }

  private profileOf(execution: TradeExecution): TradingProfileRow | undefined {
    const { walletId, symbol, entryInterval, marketType } = execution;
    if (isOpenedByHand(execution) || !entryInterval) return undefined;
    return this.profileByWatchedMarket.get(watchedMarketKey({ walletId, symbol, interval: entryInterval, marketType: marketType ?? 'FUTURES' }));
  }
}

const loadWatcherProfiles = async (executions: TradeExecution[]): Promise<WatcherProfile[]> => {
  const watchedWalletIds = [...new Set(
    executions.filter((execution) => !isOpenedByHand(execution) && execution.entryInterval).map((execution) => execution.walletId)
  )];
  if (watchedWalletIds.length === 0) return [];

  return db
    .select({
      walletId: activeWatchers.walletId,
      symbol: activeWatchers.symbol,
      interval: activeWatchers.interval,
      marketType: activeWatchers.marketType,
      profile: tradingProfiles,
    })
    .from(activeWatchers)
    .innerJoin(tradingProfiles, eq(tradingProfiles.id, activeWatchers.profileId))
    .where(inArray(activeWatchers.walletId, watchedWalletIds));
};

export const loadTrailingSettings = async (executions: TradeExecution[]): Promise<TrailingSettings> => {
  const walletIds = [...new Set(executions.map((execution) => execution.walletId))];
  if (walletIds.length === 0) return new TrailingSettings([], []);

  const configs = await db.select().from(autoTradingConfig).where(inArray(autoTradingConfig.walletId, walletIds));
  const overrides = await db.select().from(symbolTrailingStopOverrides).where(inArray(symbolTrailingStopOverrides.walletId, walletIds));

  return new TrailingSettings(configs, overrides, await loadWatcherProfiles(executions));
};
