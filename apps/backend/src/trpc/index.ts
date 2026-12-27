import type { ProtectionUpdateReport } from '@marketmind/types';
import { initTRPC, TRPCError } from '@trpc/server';
import { env } from '../env';
import { protectionUpdateOf, type Refusal, refusalOf } from '../utils/trpc-errors';
import type { Context } from './context';

const t = initTRPC.context<Context>().create({
  errorFormatter: ({ shape, error }) => {
    const refusal = refusalOf(error);
    const protectionUpdate = protectionUpdateOf(error);
    const data: typeof shape.data & { refusal?: Refusal; protectionUpdate?: ProtectionUpdateReport } = {
      ...shape.data,
      ...(refusal ? { refusal } : {}),
      ...(protectionUpdate ? { protectionUpdate } : {}),
    };
    return { ...shape, data };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const demoOrProtectedProcedure = env.DEMO_MODE ? publicProcedure : protectedProcedure;
