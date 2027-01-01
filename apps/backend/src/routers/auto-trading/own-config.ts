import { TRADING_DEFAULTS } from '@marketmind/types';
import { and, eq, type SQL } from 'drizzle-orm';
import type { DatabaseType } from '../../db/client';
import { autoTradingConfig, type AutoTradingConfig, type Wallet } from '../../db/schema';
import type { OrderBudget } from '../../services/auto-trading/min-notional-filter';

export interface ConfigOwner {
  walletId: string;
  userId: string;
}

export const isConfigOf = ({ walletId, userId }: ConfigOwner): SQL | undefined =>
  and(eq(autoTradingConfig.walletId, walletId), eq(autoTradingConfig.userId, userId));

export const readConfig = async (db: Pick<DatabaseType, 'select'>, owner: ConfigOwner): Promise<AutoTradingConfig | undefined> => {
  const [config] = await db.select().from(autoTradingConfig).where(isConfigOf(owner)).limit(1);
  return config;
};

export const orderBudgetOf = ({ currentBalance }: Wallet, config: Pick<AutoTradingConfig, 'positionSizePercent'> | undefined): OrderBudget => ({
  walletBalance: parseFloat(currentBalance ?? '0'),
  positionSizePercent: parseFloat(config?.positionSizePercent ?? String(TRADING_DEFAULTS.POSITION_SIZE_PERCENT)),
});
