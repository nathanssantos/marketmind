import { z } from 'zod';
import { LISTED_ROWS } from '../../constants/listed-rows';
import { autoTradingLogBuffer } from '../../services/auto-trading/auto-trading-log-buffer';
import { walletQueries } from '../../services/database/walletQueries';
import { protectedProcedure, router } from '../../trpc';
import { autoTradingConfigRouter } from './config';
import { stopWallet } from './emergency-stop';
import { executeSetup } from './execute-setup';
import { autoTradingExecutionsRouter } from './executions';
import { marketIndicatorsRouter } from './market-indicators';
import { symbolSelectionRouter } from './symbol-selection';
import { autoTradingWatchersRouter } from './watchers';

export const autoTradingRouter = router({
  ...autoTradingConfigRouter._def.procedures,
  ...autoTradingExecutionsRouter._def.procedures,
  ...autoTradingWatchersRouter._def.procedures,
  ...symbolSelectionRouter._def.procedures,
  ...marketIndicatorsRouter._def.procedures,

  executeSetup: protectedProcedure
    .input(
      z.object({
        setupId: z.string(),
        walletId: z.string(),
        marketType: z.enum(['SPOT', 'FUTURES']).optional().default('FUTURES'),
      })
    )
    .mutation(({ input, ctx }) => executeSetup({ ...input, db: ctx.db, userId: ctx.user.id })),

  emergencyStop: protectedProcedure
    .input(z.object({ walletId: z.string() }))
    .mutation(async ({ input, ctx }) => stopWallet(await walletQueries.getByIdAndUser(input.walletId, ctx.user.id))),

  getRecentLogs: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        limit: z.number().min(10).max(LISTED_ROWS.MAX).default(100),
      })
    )
    .query(async ({ input, ctx }) => {
      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      return autoTradingLogBuffer.getRecentLogs(input.walletId, input.limit);
    }),
});
