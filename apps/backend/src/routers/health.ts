import { z } from 'zod';
import { APP_VERSION } from '../constants/app-version';
import { publicProcedure, router } from '../trpc';

export const healthRouter = router({
  check: publicProcedure.query(() => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: APP_VERSION,
  })),

  ping: publicProcedure
    .input(z.object({ message: z.string().optional() }))
    .query(({ input }) => ({
      pong: true,
      echo: input.message ?? 'No message provided',
    })),
});
