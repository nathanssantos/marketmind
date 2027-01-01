import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { autoTradingConfig } from '../../db/schema';
import type { OpportunityCostConfig } from './opportunity-cost-types';

export const readOpportunityCostConfigs = async (walletIds: string[]): Promise<Map<string, OpportunityCostConfig>> => {
  const configs = await db
    .select()
    .from(autoTradingConfig)
    .where(inArray(autoTradingConfig.walletId, [...new Set(walletIds)]));

  return new Map(configs.map((config) => [config.walletId, {
    opportunityCostEnabled: config.opportunityCostEnabled,
    maxHoldingPeriodBars: config.maxHoldingPeriodBars,
    stalePriceThresholdPercent: parseFloat(config.stalePriceThresholdPercent),
    staleTradeAction: config.staleTradeAction,
    timeBasedStopTighteningEnabled: config.timeBasedStopTighteningEnabled,
    timeTightenAfterBars: config.timeTightenAfterBars,
    timeTightenPercentPerBar: parseFloat(config.timeTightenPercentPerBar),
  }]));
};
