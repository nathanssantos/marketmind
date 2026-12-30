import { and, count, desc, eq, ilike, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { orders, tradeExecutions } from '../../db/schema';
import { isNotAnEntryBeingSent } from '../../services/trading/intended-entry';
import { isPaperWallet } from '../../services/binance-client';
import { createMarketClient } from '../../services/market-client-factory';
import { syncSpotOrders } from '../../services/spot/sync-spot-orders';
import { SPOT_ORDER_IN_DOUBT } from '../../services/spot/spot-trade-row';
import { STATUSES_IN_DOUBT } from '../../services/trading/entry-in-doubt';
import { walletQueries } from '../../services/database/walletQueries';
import { isLiveBinanceSpotWallet } from '../../services/wallet-snapshot';
import { protectedProcedure, router } from '../../trpc';
import { badRequest, internalServerError, notFound } from '../../utils/trpc-errors';

export const orderQueriesRouter = router({
  getOrders: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string().optional(),
        search: z.string().optional(),
        limit: z.number().min(1).max(500).default(50),
        offset: z.number().min(0).default(0),
      })
    )
    .query(async ({ input, ctx }) => {
      const whereConditions = [
        eq(orders.userId, ctx.user.id),
        eq(orders.walletId, input.walletId),
        notInArray(orders.status, [...STATUSES_IN_DOUBT, SPOT_ORDER_IN_DOUBT]),
      ];

      if (input.symbol) whereConditions.push(eq(orders.symbol, input.symbol));
      if (input.search) whereConditions.push(ilike(orders.symbol, `%${input.search}%`));

      const userOrders = await ctx.db
        .select()
        .from(orders)
        .where(and(...whereConditions))
        .orderBy(desc(orders.time))
        .limit(input.limit)
        .offset(input.offset);

      return userOrders;
    }),

  getOrdersStats: protectedProcedure
    .input(z.object({ walletId: z.string() }))
    .query(async ({ input, ctx }) => {
      const [ordersCount] = await ctx.db
        .select({ count: count() })
        .from(orders)
        .where(and(eq(orders.userId, ctx.user.id), eq(orders.walletId, input.walletId)));
      const [executionsCount] = await ctx.db
        .select({ count: count() })
        .from(tradeExecutions)
        .where(and(eq(tradeExecutions.userId, ctx.user.id), eq(tradeExecutions.walletId, input.walletId), isNotAnEntryBeingSent));
      return {
        ordersCount: ordersCount?.count ?? 0,
        executionsCount: executionsCount?.count ?? 0,
      };
    }),

  getOrderById: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        orderId: z.string(),
      })
    )
    .query(async ({ input, ctx }) => {
      const [order] = await ctx.db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.orderId, input.orderId),
            eq(orders.userId, ctx.user.id),
            eq(orders.walletId, input.walletId)
          )
        )
        .limit(1);

      if (!order) throw notFound('Order');

      return order;
    }),

  syncOrders: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (wallet.marketType && wallet.marketType !== input.marketType) {
        throw badRequest(`Cannot sync ${input.marketType} orders on ${wallet.marketType} wallet`);
      }

      try {
        if (isPaperWallet(wallet)) {
          return { synced: 0, message: 'Paper wallets do not sync with Binance' };
        }

        if (isLiveBinanceSpotWallet(wallet)) {
          await syncSpotOrders(wallet);
          return { synced: 0 };
        }

        const marketClient = createMarketClient(wallet, input.marketType);
        const binanceOrders = await marketClient.getAllOrders(input.symbol, 100);

        for (const binanceOrder of binanceOrders) {
          const [existingOrder] = await ctx.db
            .select()
            .from(orders)
            .where(and(eq(orders.walletId, input.walletId), eq(orders.orderId, binanceOrder.orderId)))
            .limit(1);

          if (existingOrder) {
            await ctx.db
              .update(orders)
              .set({
                status: binanceOrder.status,
                executedQty: binanceOrder.executedQty,
                updateTime: binanceOrder.updateTime,
              })
              .where(and(eq(orders.walletId, input.walletId), eq(orders.orderId, binanceOrder.orderId)));
          } else {
            await ctx.db.insert(orders).values({
              orderId: binanceOrder.orderId,
              userId: ctx.user.id,
              walletId: input.walletId,
              symbol: binanceOrder.symbol,
              side: binanceOrder.side,
              type: binanceOrder.type,
              price: binanceOrder.price,
              origQty: binanceOrder.origQty,
              executedQty: binanceOrder.executedQty,
              status: binanceOrder.status,
              timeInForce: binanceOrder.timeInForce,
              time: binanceOrder.time,
              updateTime: binanceOrder.updateTime,
              marketType: input.marketType,
              reduceOnly: binanceOrder.reduceOnly,
            }).onConflictDoNothing();
          }
        }

        return { synced: binanceOrders.length };
      } catch (error) {
        throw internalServerError(
          error instanceof Error ? error.message : 'Failed to sync orders',
          error,
        );
      }
    }),
});
