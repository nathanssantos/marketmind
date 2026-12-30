import type { MarketType } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { db } from '../../../db';
import { autoTradingConfig, type AutoTradingConfig, wallets } from '../../../db/schema';
import { tradingProfileQueries } from '../../database/tradingProfileQueries';
import type { OrderBudget } from '../../min-notional-filter';
import { applyProfileOverrides } from '../../profile-applicator';

export interface RotationTarget {
  walletId: string;
  interval: string;
  marketType: MarketType;
  targetWatcherCount: number;
  profileId?: string;
}

export interface SymbolSelectionSettings {
  targetWatcherCount: number;
  dynamicSymbolExcluded: string | null;
  marketType: MarketType;
  interval: string;
  profileId?: string;
  orderBudget?: OrderBudget;
  useBtcCorrelationFilter?: boolean;
  directionMode?: AutoTradingConfig['directionMode'];
}

export interface RotationSettings extends SymbolSelectionSettings {
  useDynamicSymbolSelection: boolean;
  enableAutoRotation: boolean;
  dynamicSymbolRotationInterval: AutoTradingConfig['dynamicSymbolRotationInterval'];
}

export const loadRotationSettings = async ({ walletId, ...target }: RotationTarget): Promise<RotationSettings> => {
  const [[stored], profile] = await Promise.all([
    db
      .select({ config: autoTradingConfig, currentBalance: wallets.currentBalance })
      .from(autoTradingConfig)
      .innerJoin(wallets, eq(wallets.id, autoTradingConfig.walletId))
      .where(eq(autoTradingConfig.walletId, walletId))
      .limit(1),
    target.profileId ? tradingProfileQueries.findById(target.profileId) : null,
  ]);
  if (!stored) throw new Error(`No auto-trading config found for wallet ${walletId}`);

  const config = applyProfileOverrides(stored.config, profile);

  return {
    ...target,
    useDynamicSymbolSelection: config.useDynamicSymbolSelection,
    enableAutoRotation: config.enableAutoRotation,
    dynamicSymbolRotationInterval: config.dynamicSymbolRotationInterval,
    dynamicSymbolExcluded: config.dynamicSymbolExcluded,
    orderBudget: {
      walletBalance: parseFloat(stored.currentBalance ?? '0'),
      positionSizePercent: parseFloat(config.positionSizePercent),
    },
    useBtcCorrelationFilter: config.useBtcCorrelationFilter,
    directionMode: config.directionMode,
  };
};
