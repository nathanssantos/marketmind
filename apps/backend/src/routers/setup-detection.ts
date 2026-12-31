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

export const setupDetectionRouter = router({
  listStrategies: publicProcedure
    .input(listStrategiesInputSchema.optional())
    .query(async ({ input }) => {
      const strategies = await sharedStrategyLoader.loadAllCached();

      let filtered = strategies;
      type StrategyStatus = z.infer<typeof strategyStatusSchema>;
      if (input?.includeStatuses?.length) {
        filtered = filtered.filter((s) => input.includeStatuses!.includes(s.metadata.status as StrategyStatus));
      }
      if (input?.excludeStatuses?.length) {
        filtered = filtered.filter((s) => !input.excludeStatuses!.includes(s.metadata.status as StrategyStatus));
      }

      return filtered.map((strategy) => ({
        id: strategy.metadata.id,
        name: strategy.metadata.name,
        version: strategy.metadata.version,
        description: strategy.metadata.description,
        author: strategy.metadata.author,
        tags: strategy.metadata.tags,
        status: strategy.metadata.status,
        enabled: strategy.metadata.enabled,
        recommendedTimeframes: strategy.metadata.recommendedTimeframes,
        // Surface multi-TF dependencies so the UI can render a "HTF: 4h"
        // badge and the user knows extra kline data will load on each
        // backtest tick.
        requiresTimeframes: strategy.metadata.requiresTimeframes ?? [],
        testedTimeframes: strategy.metadata.testedTimeframes ?? [],
        // Tunable parameters for the strategyParams override editor in
        // BacktestDialog. Each entry mirrors the `input.int/float(...)`
        // signature from the .pine source.
        parameters: Object.entries(strategy.metadata.parameters ?? {}).map(([key, def]) => ({
          key,
          default: def.default,
          min: def.min,
          max: def.max,
          step: def.step,
          description: def.description,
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

      let patternCandles: TriggerCandleSnapshot[] = [];
      let indicatorValues: TriggerIndicatorValues = {};

      if (execution.triggerCandleData) {
        try {
          patternCandles = JSON.parse(execution.triggerCandleData) as TriggerCandleSnapshot[];
        } catch {
          patternCandles = [];
        }
      }

      if (execution.triggerIndicatorValues) {
        try {
          indicatorValues = JSON.parse(execution.triggerIndicatorValues) as TriggerIndicatorValues;
        } catch {
          indicatorValues = {};
        }
      }

      let performance: StrategyPerformanceStats | null = null;
      if (execution.setupType && (input.symbol || execution.symbol)) {
        const perfRecord = await ctx.db.query.strategyPerformance.findFirst({
          where: and(
            eq(strategyPerformance.strategyId, execution.setupType),
            eq(strategyPerformance.symbol, input.symbol ?? execution.symbol),
          ),
        });

        if (perfRecord) {
          performance = {
            totalTrades: perfRecord.totalTrades,
            winRate: parseFloat(perfRecord.winRate),
            avgWinPercent: parseFloat(perfRecord.avgWin),
            avgLossPercent: parseFloat(perfRecord.avgLoss),
            avgRiskReward: parseFloat(perfRecord.avgRr),
            maxDrawdown: parseFloat(perfRecord.maxDrawdown),
            lastTradeAt: perfRecord.lastTradeAt?.toISOString(),
          };
        }
      }

      return {
        strategyId: execution.setupType ?? 'unknown',
        strategyName: strategy?.metadata.name ?? execution.setupType ?? 'Unknown Strategy',
        triggerKlineIndex: execution.triggerKlineIndex ?? 0,
        triggerOpenTime: execution.triggerKlineOpenTime ?? execution.openedAt.getTime(),
        patternCandles,
        indicatorValues,
        performance,
      };
    }),
});
