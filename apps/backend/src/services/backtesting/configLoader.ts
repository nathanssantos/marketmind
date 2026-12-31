import { eq } from 'drizzle-orm';
import { FILTER_DEFAULTS, TRADING_DEFAULTS, type MultiWatcherBacktestConfig, type WatcherConfig } from '@marketmind/types';
import { BACKTEST_DEFAULTS } from '../../constants';
import { db } from '../../db';
import { activeWatchers, autoTradingConfig, tradingProfiles, type AutoTradingConfig } from '../../db/schema';
import { parseEnabledSetupTypes } from '../../utils/profile-transformers';
import { applyProfileOverrides } from '../auto-trading/profile-applicator';

type RunPeriod = Pick<MultiWatcherBacktestConfig, 'startDate' | 'endDate'> & { initialCapital?: number };

type Overrides = Partial<Pick<
  MultiWatcherBacktestConfig,
  | 'tpCalculationMode'
  | 'fibonacciTargetLevel'
  | 'useMtfFilter'
  | 'useBtcCorrelationFilter'
  | 'useMarketRegimeFilter'
  | 'useDirectionFilter'
  | 'enableLongInBearMarket'
  | 'enableShortInBullMarket'
  | 'useVolumeFilter'
  | 'useFundingFilter'
  | 'useConfluenceScoring'
  | 'confluenceMinScore'
  | 'useMomentumTimingFilter'
  | 'useTrendFilter'
  | 'useStochasticFilter'
  | 'useStochasticRecoveryFilter'
  | 'useAdxFilter'
>>;

const CHOSEN_WATCHERS_DEFAULTS = {
  positionSizePercent: FILTER_DEFAULTS.positionSizePercent,
  useStochasticFilter: FILTER_DEFAULTS.useStochasticFilter,
  useStochasticRecoveryFilter: FILTER_DEFAULTS.useStochasticRecoveryFilter,
  useStochasticHtfFilter: FILTER_DEFAULTS.useStochasticHtfFilter,
  useStochasticRecoveryHtfFilter: FILTER_DEFAULTS.useStochasticRecoveryHtfFilter,
  useAdxFilter: FILTER_DEFAULTS.useAdxFilter,
  minRiskRewardRatio: BACKTEST_DEFAULTS.MIN_RISK_REWARD_RATIO,
  useCooldown: FILTER_DEFAULTS.useCooldown,
  cooldownMinutes: FILTER_DEFAULTS.cooldownMinutes,
  useMtfFilter: FILTER_DEFAULTS.useMtfFilter,
  useBtcCorrelationFilter: FILTER_DEFAULTS.useBtcCorrelationFilter,
  useMarketRegimeFilter: FILTER_DEFAULTS.useMarketRegimeFilter,
  useDirectionFilter: FILTER_DEFAULTS.useDirectionFilter,
  enableLongInBearMarket: FILTER_DEFAULTS.enableLongInBearMarket,
  enableShortInBullMarket: FILTER_DEFAULTS.enableShortInBullMarket,
  useVolumeFilter: FILTER_DEFAULTS.useVolumeFilter,
  useFundingFilter: FILTER_DEFAULTS.useFundingFilter,
  useConfluenceScoring: FILTER_DEFAULTS.useConfluenceScoring,
  confluenceMinScore: FILTER_DEFAULTS.confluenceMinScore,
  useMomentumTimingFilter: FILTER_DEFAULTS.useMomentumTimingFilter,
  useTrendFilter: FILTER_DEFAULTS.useTrendFilter,
  trendFilterPeriod: FILTER_DEFAULTS.trendFilterPeriod,
  marketType: 'FUTURES',
  leverage: 1,
  tpCalculationMode: 'default',
  fibonacciTargetLevel: 'auto',
} satisfies Partial<MultiWatcherBacktestConfig>;

type ChosenWatchersOptions = Partial<Pick<MultiWatcherBacktestConfig, keyof typeof CHOSEN_WATCHERS_DEFAULTS>>;

const withoutMissing = <Options extends object>(options: Options): Options =>
  Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined && value !== null)) as Options;

export const loadWatchers = async (config: AutoTradingConfig): Promise<WatcherConfig[]> => {
  const rows = await db.select().from(activeWatchers).where(eq(activeWatchers.walletId, config.walletId));

  return Promise.all(rows.map(async ({ symbol, interval, marketType, profileId }) => {
    const [profile] = profileId
      ? await db.select().from(tradingProfiles).where(eq(tradingProfiles.id, profileId)).limit(1)
      : [];
    const { enabledSetupTypes } = applyProfileOverrides(config, profile);
    return { symbol, interval, marketType, setupTypes: parseEnabledSetupTypes(enabledSetupTypes), profileId: profileId ?? undefined };
  }));
};

export const loadMultiWatcherConfigFromAutoTrading = async (
  walletId: string,
  { startDate, endDate, initialCapital = TRADING_DEFAULTS.INITIAL_CAPITAL }: RunPeriod,
  overrides: Overrides = {},
): Promise<MultiWatcherBacktestConfig> => {
  const [config] = await db
    .select()
    .from(autoTradingConfig)
    .where(eq(autoTradingConfig.walletId, walletId))
    .limit(1);
  if (!config) throw new Error(`No auto-trading config found for wallet ${walletId}`);

  const watchers = await loadWatchers(config);
  const [firstWatcher] = watchers;
  if (!firstWatcher) throw new Error(`No active watchers found for wallet ${walletId}`);

  return {
    watchers,
    startDate,
    endDate,
    initialCapital,
    positionSizePercent: parseFloat(config.positionSizePercent),
    maxConcurrentPositions: config.maxConcurrentPositions,
    useStochasticFilter: config.useStochasticFilter,
    useStochasticRecoveryFilter: config.useStochasticRecoveryFilter,
    useAdxFilter: config.useAdxFilter,
    useMtfFilter: config.useMtfFilter,
    useBtcCorrelationFilter: config.useBtcCorrelationFilter,
    useMarketRegimeFilter: config.useMarketRegimeFilter,
    useDirectionFilter: config.useDirectionFilter,
    enableLongInBearMarket: config.enableLongInBearMarket,
    enableShortInBullMarket: config.enableShortInBullMarket,
    useVolumeFilter: config.useVolumeFilter,
    useFundingFilter: config.useFundingFilter,
    useConfluenceScoring: config.useConfluenceScoring,
    confluenceMinScore: config.confluenceMinScore,
    useMomentumTimingFilter: config.useMomentumTimingFilter,
    useTrendFilter: config.useTrendFilter,
    trendFilterPeriod: FILTER_DEFAULTS.trendFilterPeriod,
    setupTypes: parseEnabledSetupTypes(config.enabledSetupTypes),
    useSharedExposure: true,
    marketType: firstWatcher.marketType ?? 'FUTURES',
    leverage: config.leverage ?? 1,
    tpCalculationMode: config.tpCalculationMode,
    fibonacciTargetLevel: config.fibonacciTargetLevel,
    ...withoutMissing(overrides),
  };
};

export const buildMultiWatcherConfigFromWatchers = (
  watchers: WatcherConfig[],
  { startDate, endDate, initialCapital, ...options }: Required<RunPeriod> & ChosenWatchersOptions,
): MultiWatcherBacktestConfig => ({
  ...CHOSEN_WATCHERS_DEFAULTS,
  ...withoutMissing(options),
  watchers,
  startDate,
  endDate,
  initialCapital,
  setupTypes: [...new Set(watchers.flatMap(({ setupTypes }) => setupTypes ?? []))],
  useSharedExposure: true,
});
