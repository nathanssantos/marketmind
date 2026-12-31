import { multiWatcherBacktestInputSchema, type MultiWatcherBacktestConfig } from '@marketmind/types';
import type { z } from 'zod';
import { logger } from '../../logging/logger';
import { BacktestProgressReporter } from '../../services/backtesting/BacktestProgressReporter';
import { buildMultiWatcherConfigFromWatchers, loadMultiWatcherConfigFromAutoTrading } from '../../services/backtesting/configLoader';
import { MultiWatcherBacktestEngine } from '../../services/backtesting/MultiWatcherBacktestEngine';
import { protectedProcedure } from '../../trpc';
import { generateEntityId } from '../../utils/id';
import { badRequest } from '../../utils/trpc-errors';
import { describeFailure, multiWatcherResults, summarizeRun, type CachedMultiWatcherResult } from './shared';

type MultiWatcherInput = z.output<typeof multiWatcherBacktestInputSchema>;

const chosenFilters = (input: MultiWatcherInput) => ({
  tpCalculationMode: input.tpCalculationMode,
  fibonacciTargetLevel: input.fibonacciTargetLevel,
  useMtfFilter: input.useMtfFilter,
  useBtcCorrelationFilter: input.useBtcCorrelationFilter,
  useMarketRegimeFilter: input.useMarketRegimeFilter,
  useVolumeFilter: input.useVolumeFilter,
  useFundingFilter: input.useFundingFilter,
  useConfluenceScoring: input.useConfluenceScoring,
  confluenceMinScore: input.confluenceMinScore,
  useMomentumTimingFilter: input.useMomentumTimingFilter,
  useTrendFilter: input.useTrendFilter,
  useStochasticFilter: input.useStochasticFilter,
  useAdxFilter: input.useAdxFilter,
});

const buildConfig = async (input: MultiWatcherInput): Promise<MultiWatcherBacktestConfig> => {
  const { walletId, watchers, startDate, endDate, initialCapital } = input;
  if (walletId) {
    return loadMultiWatcherConfigFromAutoTrading(walletId, { startDate, endDate, initialCapital }, chosenFilters(input));
  }
  if (!watchers || watchers.length === 0) throw badRequest('Either walletId or watchers must be provided');

  return buildMultiWatcherConfigFromWatchers(watchers, {
    ...chosenFilters(input),
    startDate,
    endDate,
    initialCapital,
    positionSizePercent: input.positionSizePercent,
    minRiskRewardRatio: input.minRiskRewardRatio,
    cooldownMinutes: input.cooldownMinutes,
    marketType: input.marketType,
    leverage: input.leverage,
    trendFilterPeriod: input.trendFilterPeriod,
  });
};

const cacheRun = (data: CachedMultiWatcherResult): void => {
  multiWatcherResults.set(data.id, { createdAt: Date.now(), data });
};

const executeRun = async (backtestId: string, config: MultiWatcherBacktestConfig, reporter: BacktestProgressReporter): Promise<void> => {
  try {
    const result = await new MultiWatcherBacktestEngine(config).run(reporter);
    cacheRun({ ...result, id: backtestId, status: 'COMPLETED' });
    logger.info(
      { backtestId, ...summarizeRun(result, config.initialCapital), watcherStats: result.watcherStats },
      'Multi-watcher backtest completed successfully',
    );
    reporter.complete(backtestId);
  } catch (error) {
    logger.error({ backtestId, ...describeFailure(error) }, 'Multi-watcher backtest failed');
    cacheRun({ id: backtestId, status: 'FAILED' });
    reporter.fail(error instanceof Error ? error.message : 'Multi-watcher backtest failed');
  }
};

export const multiProcedures = {
  multiWatcher: protectedProcedure
    .input(multiWatcherBacktestInputSchema)
    .mutation(async ({ ctx, input }) => {
      const backtestId = generateEntityId();
      const config = await buildConfig(input);
      cacheRun({ id: backtestId, status: 'RUNNING', config });

      const { startDate, endDate } = input;
      logger.info({ backtestId, watchersCount: config.watchers.length, startDate, endDate }, 'Starting multi-watcher backtest');

      const reporter = new BacktestProgressReporter({ backtestId, userId: ctx.user.id, wsService: ctx.websocket });
      void executeRun(backtestId, config, reporter);

      return { backtestId };
    }),
};
