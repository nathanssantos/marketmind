import { z } from 'zod';
import { tradeExecutions } from '../../db/schema';
import { walletQueries } from '../../services/database/walletQueries';
import { protectedProcedure } from '../../trpc';
import { startOfPeriodInTz } from '../../utils/tz-bucket';
import { areClosedTradesOf } from './closed-trades';
import { readDailyPerformance } from './daily-performance';
import { readEquityCurve } from './equity-curve';
import { summarizeBySetup } from './setup-stats';

const CALENDAR = { FIRST_YEAR: 2000, LAST_YEAR: 2100, MONTHS: 12 } as const;

export const statsProcedures = {
  getSetupStats: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        period: z.enum(['day', 'week', 'month', 'all']).default('all'),
        tz: z.string().default('UTC'),
      })
    )
    .query(async ({ input: { walletId, period, tz }, ctx }) => {
      const from = period === 'all' ? undefined : startOfPeriodInTz(period, tz);
      const trades = await ctx.db
        .select()
        .from(tradeExecutions)
        .where(areClosedTradesOf({ walletId, userId: ctx.user.id, from }));
      return summarizeBySetup(trades);
    }),

  getDailyPerformance: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        year: z.number().int().min(CALENDAR.FIRST_YEAR).max(CALENDAR.LAST_YEAR),
        month: z.number().int().min(1).max(CALENDAR.MONTHS),
        tz: z.string().default('UTC'),
      })
    )
    .query(async ({ input: { walletId, ...month }, ctx }) => {
      const wallet = await walletQueries.findByIdAndUser(walletId, ctx.user.id, { throwIfNotFound: false });
      return wallet ? readDailyPerformance(ctx.db, wallet, month) : [];
    }),

  getEquityCurve: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        interval: z.enum(['1h', '1d']).default('1d'),
        tz: z.string().default('UTC'),
      })
    )
    .query(async ({ input, ctx }) => readEquityCurve(await walletQueries.getByIdAndUser(input.walletId, ctx.user.id))),
};
