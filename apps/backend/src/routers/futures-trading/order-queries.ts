import type { MarketType } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { orders, type Wallet } from '../../db/schema';
import { mapBinanceErrorToTRPC } from '../../services/binance/binance-error-handler';
import {
  createBinanceFuturesClient,
  getOpenAlgoOrders,
  isPaperWallet,
} from '../../services/binance/binance-futures-client';
import { isCustomSymbol } from '../../services/custom-symbols/custom-symbol-registry';
import { walletQueries } from '../../services/database/walletQueries';
import { WORKING_ORDER_STATUSES } from '../../services/spot/spot-trade-row';
import { isLiveBinanceSpotWallet } from '../../services/wallets/wallet-snapshot';
import { protectedProcedure, router } from '../../trpc';

const marketOfOpenOrders = (wallet: Wallet): MarketType => (isLiveBinanceSpotWallet(wallet) ? 'SPOT' : 'FUTURES');
const statusesOfOpenOrders = (wallet: Wallet): string[] => (isLiveBinanceSpotWallet(wallet) ? WORKING_ORDER_STATUSES : ['NEW']);

export const orderQueriesRouter = router({
  getOpenOrders: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string().optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      if (isCustomSymbol(input.symbol)) return [];

      let wallet: Wallet;
      try {
        wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }

      const whereConditions = [
        eq(orders.userId, ctx.user.id),
        eq(orders.walletId, input.walletId),
        eq(orders.marketType, marketOfOpenOrders(wallet)),
        inArray(orders.status, statusesOfOpenOrders(wallet)),
      ];

      if (input.symbol) {
        whereConditions.push(eq(orders.symbol, input.symbol));
      }

      return ctx.db.select().from(orders).where(and(...whereConditions));
    }),

  getOpenAlgoOrders: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string().optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      if (isCustomSymbol(input.symbol)) return [];

      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (isPaperWallet(wallet) || isLiveBinanceSpotWallet(wallet)) {
        return [];
      }

      try {
        const client = createBinanceFuturesClient(wallet);
        return await getOpenAlgoOrders(client, input.symbol);
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  getOpenDbOrderIds: protectedProcedure
    .input(z.object({ walletId: z.string() }))
    .query(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      const result = await ctx.db
        .select({ orderId: orders.orderId })
        .from(orders)
        .where(
          and(
            eq(orders.userId, ctx.user.id),
            eq(orders.walletId, input.walletId),
            inArray(orders.status, statusesOfOpenOrders(wallet)),
            eq(orders.marketType, marketOfOpenOrders(wallet))
          )
        );
      return result.map((r) => r.orderId);
    }),
});
