import { FILTER_DEFAULTS, getDefaultFee, type BacktestConfig } from '@marketmind/types';
import { BACKTEST_DEFAULTS } from '../../constants';
import { applyFilterDefaults } from '../filters/filter-registry';

export type BacktestRules = BacktestConfig & { commission: number };

export const backtestRulesOf = (config: BacktestConfig): BacktestRules => ({
  ...applyFilterDefaults(config, FILTER_DEFAULTS),
  useAlgorithmicLevels: config.useAlgorithmicLevels ?? true,
  commission: config.commission ?? getDefaultFee(config.marketType ?? 'FUTURES'),
  useFundingFilter: config.useFundingFilter ?? (config.marketType === 'FUTURES' && FILTER_DEFAULTS.useFundingFilter),
  minRiskRewardRatio: config.minRiskRewardRatio ?? BACKTEST_DEFAULTS.MIN_RISK_REWARD_RATIO,
  minRiskRewardRatioLong: config.minRiskRewardRatioLong ?? FILTER_DEFAULTS.minRiskRewardRatioLong,
  minRiskRewardRatioShort: config.minRiskRewardRatioShort ?? FILTER_DEFAULTS.minRiskRewardRatioShort,
  positionSizePercent: config.positionSizePercent ?? FILTER_DEFAULTS.positionSizePercent,
  useCooldown: config.useCooldown ?? FILTER_DEFAULTS.useCooldown,
  cooldownMinutes: config.cooldownMinutes ?? FILTER_DEFAULTS.cooldownMinutes,
  leverage: config.leverage ?? 1,
  tpCalculationMode: config.tpCalculationMode ?? 'default',
  fibonacciTargetLevel: config.fibonacciTargetLevel ?? 'auto',
});
