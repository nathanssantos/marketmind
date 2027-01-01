import { z } from 'zod';
import { protectedProcedure, router } from '../trpc';
import {
  fetchAllFees,
} from '../services/wallets/fee-service';
import { walletQueries } from '../services/database/walletQueries';

export const feesRouter = router({

  forWallet: protectedProcedure
    .input(z.object({ walletId: z.string() }))
    .query(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const fees = await fetchAllFees(wallet);

      return {
        spot: {
          maker: fees.spot.maker,
          taker: fees.spot.taker,
          makerPercent: fees.spot.maker * 100,
          takerPercent: fees.spot.taker * 100,
        },
        futures: {
          maker: fees.futures.maker,
          taker: fees.futures.taker,
          makerPercent: fees.futures.maker * 100,
          takerPercent: fees.futures.taker * 100,
        },
        vipLevel: fees.vipLevel,
        hasBnbDiscount: fees.hasBnbDiscount,
        lastUpdated: fees.lastUpdated.toISOString(),
      };
    }),
});
