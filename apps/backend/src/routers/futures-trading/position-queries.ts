import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { positions } from '../../db/schema';
import { guardBinanceBan, mapBinanceErrorToTRPC } from '../../services/binance/binance-error-handler';
import {
  createBinanceFuturesClient,
  getPositions as getFuturesPositions,
  isPaperWallet,
} from '../../services/binance/binance-futures-client';
import { walletQueries } from '../../services/database/walletQueries';
import { logger, serializeError } from '../../logging/logger';
import { protectedProcedure, router } from '../../trpc';


export const positionQueriesRouter = router({
  getPositions: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
      })
    )
    .query(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (isPaperWallet(wallet)) {
        const dbPositions = await ctx.db
          .select()
          .from(positions)
          .where(
            and(
              eq(positions.userId, ctx.user.id),
              eq(positions.walletId, input.walletId),
              eq(positions.status, 'open'),
              eq(positions.marketType, 'FUTURES')
            )
          )
          .orderBy(desc(positions.createdAt));

        return dbPositions;
      }

      guardBinanceBan();

      try {
        const client = createBinanceFuturesClient(wallet);
        return await getFuturesPositions(client);
      } catch (error) {
        logger.trace({ error: serializeError(error) }, 'Failed to get futures positions');
        throw mapBinanceErrorToTRPC(error);
      }
    }),
});
