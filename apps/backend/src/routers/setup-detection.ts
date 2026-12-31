import type {
  StrategyPerformanceStats,
  StrategyVisualizationData,
  TriggerCandleSnapshot,
  TriggerIndicatorValues,
} from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { strategyPerformance, tradeExecutions } from '../db/schema';
import { protectedProcedure, publicProcedure, router } from '../trpc';
import { createStrategyLibrary } from '../services/pine/strategy-library';

const sharedStrategyLoader = createStrategyLibrary();

const strategyStatusSchema = z.enum(['active', 'experimental', 'deprecated', 'unprofitable']);

const listStrategiesInputSchema = z.object({
  includeStatuses: z.array(strategyStatusSchema).optional(),
  excludeStatuses: z.array(strategyStatusSchema).optional(),
  includeUnprofitable: z.boolean().optional(),
});

const parseStored = <T>(json: string | null, fallback: T): T => {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
};

const readPerformance = (record: typeof strategyPerformance.$inferSelect): StrategyPerformanceStats => ({
  totalTrades: record.totalTrades,
  winRate: parseFloat(record.winRate),
  avgWinPercent: parseFloat(record.avgWin),
  avgLossPercent: parseFloat(record.avgLoss),
  avgRiskReward: parseFloat(record.avgRr),
  maxDrawdown: parseFloat(record.maxDrawdown),
  lastTradeAt: record.lastTradeAt?.toISOString(),
});

export const setupDetectionRouter = router({
  listStrategies: publicProcedure
    .input(listStrategiesInputSchema.optional())
    .query(async ({ input }) => {
      const strategies = await sharedStrategyLoader.loadAllCached();

      const included = input?.includeStatuses?.length ? new Set<string>(input.includeStatuses) : null;
      const excluded = new Set<string>(input?.excludeStatuses);

      return strategies
        .filter(({ metadata: { status } }) => (included?.has(status) ?? true) && !excluded.has(status))
        .map(({ metadata }) => ({
          id: metadata.id,
          name: metadata.name,
          version: metadata.version,
          description: metadata.description,
          author: metadata.author,
          tags: metadata.tags,
          status: metadata.status,
          enabled: metadata.enabled,
          recommendedTimeframes: metadata.recommendedTimeframes,
          requiresTimeframes: metadata.requiresTimeframes,
          testedTimeframes: metadata.testedTimeframes,
          parameters: Object.entries(metadata.parameters).map(([key, { default: defaultValue, min, max, step, description }]) => ({
            key,
            default: defaultValue,
            min,
            max,
            step,
            description,
          })),
        }));
    }),

  getTradeVisualizationData: protectedProcedure
    .input(z.object({
      executionId: z.string(),
      symbol: z.string().optional(),
      interval: z.string().optional(),
    }))
    .query(async ({ ctx, input }): Promise<StrategyVisualizationData | null> => {
      const execution = await ctx.db.query.tradeExecutions.findFirst({
        where: and(
          eq(tradeExecutions.id, input.executionId),
          eq(tradeExecutions.userId, ctx.user.id),
        ),
      });

      if (!execution) return null;

      const strategies = await sharedStrategyLoader.loadAllCached();
      const strategy = strategies.find((s) => s.metadata.id === execution.setupType);

      const performance = execution.setupType
        ? await ctx.db.query.strategyPerformance.findFirst({
          where: and(
            eq(strategyPerformance.strategyId, execution.setupType),
            eq(strategyPerformance.symbol, input.symbol ?? execution.symbol),
          ),
        })
        : undefined;

      return {
        strategyId: execution.setupType ?? 'unknown',
        strategyName: strategy?.metadata.name ?? execution.setupType ?? 'Unknown Strategy',
        triggerKlineIndex: execution.triggerKlineIndex ?? 0,
        triggerOpenTime: execution.triggerKlineOpenTime ?? execution.openedAt.getTime(),
        patternCandles: parseStored<TriggerCandleSnapshot[]>(execution.triggerCandleData, []),
        indicatorValues: parseStored<TriggerIndicatorValues>(execution.triggerIndicatorValues, {}),
        performance: performance ? readPerformance(performance) : null,
      };
    }),
});
