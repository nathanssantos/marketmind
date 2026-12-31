import { checkEntryLevels, type EntryLevelsRefusal } from '@marketmind/risk';
import type { PositionSide, TradingSetup } from '@marketmind/types';
import { BACKTEST_DEFAULTS } from '../../../constants';
import type { AutoTradingConfig } from '../../../db/schema';
import type { WatcherLogBuffer } from '../watcher-batch-logger';

type MinRewardToRisk = Pick<AutoTradingConfig, 'minRiskRewardRatioLong' | 'minRiskRewardRatioShort'>;

export const minRewardToRiskOf = (config: MinRewardToRisk | null, side: PositionSide): number => {
  const configured = side === 'LONG' ? config?.minRiskRewardRatioLong : config?.minRiskRewardRatioShort;
  if (configured) return parseFloat(configured);
  return side === 'LONG' ? BACKTEST_DEFAULTS.MIN_RISK_REWARD_RATIO_LONG : BACKTEST_DEFAULTS.MIN_RISK_REWARD_RATIO_SHORT;
};

export const isBeyondEntry = ({ direction, entryPrice }: Pick<TradingSetup, 'direction' | 'entryPrice'>, target: number): boolean =>
  direction === 'LONG' ? target > entryPrice : target < entryPrice;

const REASON_AT_THE_CURRENT_PRICE: Record<EntryLevelsRefusal, string> = {
  STOP_ALREADY_PASSED: 'Invalid SL after slippage',
  REWARD_TOO_SMALL: 'R:R too low after slippage',
};

interface EntryAtPrice {
  setup: TradingSetup;
  takeProfit: number | undefined;
  entryPrice: number;
  config: MinRewardToRisk;
  logBuffer: WatcherLogBuffer;
}

export const areLevelsValidAt = ({ setup, takeProfit, entryPrice, config, logBuffer }: EntryAtPrice): boolean => {
  const minRequired = minRewardToRiskOf(config, setup.direction);
  const stopLoss = setup.stopLoss === 0 ? null : setup.stopLoss;
  const { rewardToRisk, refusal } = checkEntryLevels({ side: setup.direction, entryPrice, stopLoss, takeProfit: takeProfit === 0 ? null : takeProfit, minRewardToRisk: minRequired });
  if (!refusal) return true;

  const reason = REASON_AT_THE_CURRENT_PRICE[refusal];
  logBuffer.addRejection({
    setupType: setup.type,
    direction: setup.direction,
    reason,
    details: { actualEntry: entryPrice.toFixed(4), stopLoss: setup.stopLoss ?? '-', finalRR: rewardToRisk?.toFixed(2) ?? '-', minRequired },
  });
  logBuffer.warn('✗', reason, { setup: setup.type, actualEntry: entryPrice.toFixed(4) });
  return false;
};
