import { z } from 'zod';
import { protectedProcedure } from '../../trpc';
import { readPerformance } from './performance';

export const tradeProcedures = {
  getPerformance: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        period: z.enum(['day', 'week', 'month', 'all']).default('all'),
        tz: z.string().default('UTC'),
      })
    )
    .query(({ input, ctx }) => readPerformance(ctx.db, { ...input, userId: ctx.user.id })),
};
