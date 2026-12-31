import { z } from 'zod';
import { autoTradingConfig } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { createWatcherId } from '../../services/auto-trading/types';
import { assertWalletIsActive, walletQueries } from '../../services/database/walletQueries';
import { checkKlineAvailability } from '../../services/klines/kline-prefetch';
import { protectedProcedure, router } from '../../trpc';
import { assertNotLiveSpot } from '../../utils/trading-validation';
import { badRequest } from '../../utils/trpc-errors';
import { log } from './log';
import { isConfigOf } from './own-config';
import { bulkWatchersInput, exchangeOf, startWatchersInBulk } from './start-watchers-in-bulk';

export const autoTradingWatchersRouter = router({
  startWatcher: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        interval: z.string(),
        profileId: z.string().optional(),
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
      })
    )
    .mutation(async ({ input, ctx }) => {
      log('> startWatcher called', { walletId: input.walletId, symbol: input.symbol, interval: input.interval, profileId: input.profileId, marketType: input.marketType });

      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      assertWalletIsActive(wallet);

      if (wallet.marketType && wallet.marketType !== input.marketType) {
        throw badRequest(`Cannot start ${input.marketType} watcher on ${wallet.marketType} wallet`);
      }
      assertNotLiveSpot(wallet, input.marketType);

      const klineCheck = await checkKlineAvailability(input.symbol, input.interval, input.marketType);

      if (!klineCheck.hasSufficient) {
        log('! Symbol has insufficient klines', {
          symbol: input.symbol,
          interval: input.interval,
          marketType: input.marketType,
          totalAvailable: klineCheck.totalAvailable,
          required: klineCheck.required,
          apiExhausted: klineCheck.apiExhausted,
        });
        throw badRequest(
          `Symbol ${input.symbol} has insufficient historical data: ${klineCheck.totalAvailable}/${klineCheck.required} klines available`,
        );
      }

      await ctx.db
        .update(autoTradingConfig)
        .set({ isEnabled: true, updatedAt: new Date() })
        .where(isConfigOf({ walletId: input.walletId, userId: ctx.user.id }));

      const exchange = exchangeOf(wallet);

      await autoTradingScheduler.startWatcher(
        input.walletId,
        ctx.user.id,
        input.symbol,
        input.interval,
        input.profileId,
        false,
        input.marketType,
        true,
        false,
        false,
        undefined,
        exchange
      );

      log('✓ Watcher started', { walletId: input.walletId, symbol: input.symbol, interval: input.interval, profileId: input.profileId, marketType: input.marketType, exchange });

      return { success: true };
    }),

  stopWatcher: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        interval: z.string(),
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
      })
    )
    .mutation(async ({ input, ctx }) => {
      log('✗ stopWatcher called', { walletId: input.walletId, symbol: input.symbol, interval: input.interval, marketType: input.marketType });

      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      await autoTradingScheduler.stopWatcher(input.walletId, input.symbol, input.interval, input.marketType);

      log('✓ Watcher stopped', { walletId: input.walletId, symbol: input.symbol, interval: input.interval, marketType: input.marketType });

      return { success: true };
    }),

  stopAllWatchers: protectedProcedure
    .input(z.object({ walletId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      log('✗ stopAllWatchers called', { walletId: input.walletId });

      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      await ctx.db
        .update(autoTradingConfig)
        .set({ isEnabled: false, updatedAt: new Date() })
        .where(isConfigOf({ walletId: input.walletId, userId: ctx.user.id }));

      await autoTradingScheduler.stopAllWatchersForWallet(input.walletId);

      log('✓ All watchers stopped', { walletId: input.walletId });

      return { success: true };
    }),

  getWatcherStatus: protectedProcedure
    .input(z.object({ walletId: z.string() }))
    .query(async ({ input, ctx }) => {
      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const memoryStatus = autoTradingScheduler.getWatcherStatus(input.walletId);
      const dbStatus = await autoTradingScheduler.getWatcherStatusFromDb(input.walletId);
      const activeWatchers = autoTradingScheduler.getActiveWatchers().filter(({ watcherId }) => watcherId.startsWith(input.walletId));

      return {
        active: memoryStatus.active,
        watchers: memoryStatus.watchers,
        activeWatchers: memoryStatus.active
          ? activeWatchers
          : dbStatus.watcherDetails.map(w => ({ watcherId: createWatcherId({ walletId: input.walletId, ...w }), ...w })),
        persistedWatchers: dbStatus.watchers,
      };
    }),

  startWatchersBulk: protectedProcedure
    .input(bulkWatchersInput)
    .mutation(({ input, ctx }) => startWatchersInBulk({ db: ctx.db, userId: ctx.user.id, request: input })),
});
