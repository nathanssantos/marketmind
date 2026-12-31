import { calculateMaxPositionValue } from '@marketmind/risk';
import { AUTO_TRADING_CONFIG } from '@marketmind/types';
import { z } from 'zod';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { getDynamicSymbolRotationService } from '../../services/auto-trading/dynamic-symbol-rotation';
import { getOpportunityScoringService } from '../../services/auto-trading/opportunity-scoring';
import { loadRotationSettings } from '../../services/auto-trading/rotation/rotation-settings';
import { assertWalletIsActive, walletQueries } from '../../services/database/walletQueries';
import { getMarketCapDataService } from '../../services/market-data/market-cap-data';
import { protectedProcedure, router } from '../../trpc';
import { transformAutoTradingConfig } from '../../utils/profile-transformers';
import { badRequest, notFound } from '../../utils/trpc-errors';
import { log, logApiTable } from './log';
import { orderBudgetOf, readConfig } from './own-config';
import { quickStartInput, selectSymbolsForQuickStart } from './quick-start-symbols';

const ROTATION_HISTORY_MAX = 50;

export const symbolSelectionRouter = router({
  getTopCoinsByMarketCap: protectedProcedure
    .input(
      z.object({
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
        limit: z.number().min(1).max(AUTO_TRADING_CONFIG.TARGET_COUNT.MAX).default(AUTO_TRADING_CONFIG.TARGET_COUNT.MAX),
      })
    )
    .query(async ({ input }) => {
      log('> getTopCoinsByMarketCap called', { marketType: input.marketType, limit: input.limit });
      const marketCapService = getMarketCapDataService();
      const coins = await marketCapService.getTopCoinsByMarketCap(input.limit, input.marketType);
      log('✓ Top coins fetched', { count: coins.length });
      return coins;
    }),

  getDynamicSymbolScores: protectedProcedure
    .input(
      z.object({
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
        limit: z.number().min(1).max(AUTO_TRADING_CONFIG.TARGET_COUNT.MAX * AUTO_TRADING_CONFIG.SYMBOL_FETCH_MULTIPLIER).default(AUTO_TRADING_CONFIG.TARGET_COUNT.DEFAULT),
      })
    )
    .query(async ({ input }) => {
      const scoringService = getOpportunityScoringService();
      const scores = await scoringService.getSymbolScores(input.marketType, input.limit);
      logApiTable('getDynamicSymbolScores', [
        ['Market Type', input.marketType],
        ['Limit', input.limit],
        ['Scores Fetched', `✓ ${scores.length}`],
      ]);
      return scores;
    }),

  getFilteredSymbolsForQuickStart: protectedProcedure
    .input(quickStartInput)
    .query(({ input, ctx }) => selectSymbolsForQuickStart({ db: ctx.db, userId: ctx.user.id, request: input })),

  getCapitalLimits: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
      })
    )
    .query(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const config = await readConfig(ctx.db, { walletId: input.walletId, userId: ctx.user.id });

      const { walletBalance, positionSizePercent } = orderBudgetOf(wallet, config);

      return { walletBalance, positionSizePercent, orderValue: calculateMaxPositionValue(walletBalance, positionSizePercent) };
    }),

  triggerSymbolRotation: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      log('> triggerSymbolRotation called', { walletId: input.walletId });

      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      assertWalletIsActive(wallet);

      const config = await readConfig(ctx.db, { walletId: input.walletId, userId: ctx.user.id });

      if (!config) throw notFound('Auto-trading config');

      const transformedConfig = transformAutoTradingConfig(config);

      if (!transformedConfig.useDynamicSymbolSelection) {
        throw badRequest('Dynamic symbol selection is not enabled');
      }

      const activeCount = autoTradingScheduler.getDynamicWatcherCount(input.walletId);
      const targetCount = activeCount > 0 ? activeCount : AUTO_TRADING_CONFIG.TARGET_COUNT.DEFAULT;

      const rotationConfig = autoTradingScheduler.getRotationConfig(input.walletId);
      if (!rotationConfig) throw badRequest('No active rotation found. Start watchers first.');

      const result = await autoTradingScheduler.triggerManualRotation(
        input.walletId,
        ctx.user.id,
        await loadRotationSettings({
          walletId: input.walletId,
          interval: rotationConfig.interval,
          marketType: rotationConfig.marketType,
          targetWatcherCount: targetCount,
          profileId: autoTradingScheduler.getRotationProfileId(input.walletId),
        })
      );

      log('✓ Symbol rotation completed', {
        walletId: input.walletId,
        added: result.added.length,
        removed: result.removed.length,
      });

      return result;
    }),

  getRotationHistory: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        limit: z.number().min(1).max(ROTATION_HISTORY_MAX).default(10),
      })
    )
    .query(async ({ input, ctx }) => {
      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const rotationService = getDynamicSymbolRotationService();
      const history = rotationService.getRotationHistory(input.walletId, input.limit);
      const nextRotation = autoTradingScheduler.getNextRotationTime(input.walletId);
      const isActive = autoTradingScheduler.isRotationActive(input.walletId);

      return {
        history,
        nextRotation,
        isActive,
      };
    }),

  getRotationStatus: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
      })
    )
    .query(async ({ input, ctx }) => {
      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const nextRotation = autoTradingScheduler.getNextRotationTime(input.walletId);
      const isActive = autoTradingScheduler.isRotationActive(input.walletId);

      return {
        isActive,
        nextRotation,
      };
    }),
});
