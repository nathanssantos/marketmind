import type { DatabaseType } from '../../db/client';
import { ACTIVE_TRADE_STATUSES, DEFAULT_CURRENCY, EXCHANGE_IDS } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { orders, positions, tradeExecutions, wallets } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { getWalletType } from '../../services/binance/binance-client';
import { binanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { binanceUserStreamService } from '../../services/binance/binance-user-stream';
import { walletQueries } from '../../services/database/walletQueries';
import { encryptApiKey } from '../../services/account/encryption';
import { getWebSocketService } from '../../services/websocket';
import { protectedProcedure, router } from '../../trpc';
import { generateEntityId } from '../../utils/id';
import { badRequest, notFound, preconditionFailed, refused } from '../../utils/trpc-errors';
import { doesExchangeRefuseKeyOf } from './exchange-key-check';
import { openBinanceWallet, openBinanceWalletWithKeyOf } from './open-binance-wallet';
import { WALLET_SAFE_COLUMNS } from './shared';

const IB_CURRENCY = 'USD';
const IB_GATEWAY_CREDENTIAL = 'ib-gateway';

const createInteractiveBrokersWallet = async (
  ctx: { db: DatabaseType; user: { id: string } },
  input: { name: string; walletType: 'live' | 'testnet'; marketType: 'SPOT' | 'FUTURES' },
) => {
  if (input.marketType === 'FUTURES') throw badRequest('Interactive Brokers wallets trade stocks only; choose Spot');

  const walletId = generateEntityId();
  await ctx.db.insert(wallets).values({
    id: walletId,
    userId: ctx.user.id,
    name: input.name,
    walletType: input.walletType,
    marketType: 'SPOT',
    exchange: 'INTERACTIVE_BROKERS',
    apiKeyEncrypted: encryptApiKey(IB_GATEWAY_CREDENTIAL),
    apiSecretEncrypted: encryptApiKey(IB_GATEWAY_CREDENTIAL),
    initialBalance: '0',
    currentBalance: '0',
    currency: IB_CURRENCY,
    isActive: true,
  });

  return {
    id: walletId,
    name: input.name,
    walletType: input.walletType,
    marketType: 'SPOT' as const,
    exchange: 'INTERACTIVE_BROKERS' as const,
    initialBalance: '0',
    currentBalance: '0',
    currency: IB_CURRENCY,
  };
};

const RESTING_ORDER_STATUSES = ['NEW', 'PARTIALLY_FILLED'] as const;

const LIVE_WALLET_STILL_TRADING =
  'This wallet has open positions or pending orders. Close the positions and cancel the orders before deleting it.';
const LIVE_WALLET_KEY_REFUSED =
  'Binance refused the API key of this wallet. Its open positions and orders stay on Binance if it is deleted.';

const hasActiveTradeOrRestingOrder = async (db: DatabaseType, walletId: string): Promise<boolean> => {
  const [activeTrade] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), inArray(tradeExecutions.status, [...ACTIVE_TRADE_STATUSES])))
    .limit(1);
  if (activeTrade) return true;

  const [restingOrder] = await db
    .select({ orderId: orders.orderId })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), inArray(orders.status, [...RESTING_ORDER_STATUSES])))
    .limit(1);
  return restingOrder !== undefined;
};

const stopBackgroundWorkOf = async (walletId: string): Promise<void> => {
  binanceFuturesUserStreamService.unsubscribeWallet(walletId);
  binanceUserStreamService.unsubscribeWallet(walletId);
  await autoTradingScheduler.stopAllWatchersForWallet(walletId);
};

export const walletCrudRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const userWallets = await ctx.db
      .select(WALLET_SAFE_COLUMNS)
      .from(wallets)
      .where(eq(wallets.userId, ctx.user.id));

    return userWallets;
  }),

  getById: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ input, ctx }) => {
      const [wallet] = await ctx.db
        .select(WALLET_SAFE_COLUMNS)
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!wallet) throw notFound('Wallet');

      return wallet;
    }),

  createPaper: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        initialBalance: z.string().default('10000'),
        currency: z.string().default(DEFAULT_CURRENCY),
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
        exchange: z.enum(EXCHANGE_IDS).default('BINANCE'),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (input.exchange === 'INTERACTIVE_BROKERS' && input.marketType === 'FUTURES') {
        throw badRequest('Interactive Brokers wallets trade stocks only; choose Spot');
      }
      const walletId = generateEntityId();

      await ctx.db.insert(wallets).values({
        id: walletId,
        userId: ctx.user.id,
        name: input.name,
        walletType: 'paper',
        marketType: input.marketType,
        exchange: input.exchange,
        apiKeyEncrypted: 'paper-trading',
        apiSecretEncrypted: 'paper-trading',
        initialBalance: input.initialBalance,
        currentBalance: input.initialBalance,
        currency: input.currency,
        isActive: true,
      });

      const walletData = {
        id: walletId,
        name: input.name,
        walletType: 'paper' as const,
        marketType: input.marketType,
        exchange: input.exchange,
        initialBalance: input.initialBalance,
        currentBalance: input.initialBalance,
        currency: input.currency,
      };

      const wsService = getWebSocketService();
      if (wsService) {
        wsService.emitWalletUpdate(walletId, walletData);
      }

      return walletData;
    }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        apiKey: z.string().min(1),
        apiSecret: z.string().min(1),
        walletType: z.enum(['live', 'testnet']).default('testnet'),
        marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
        exchange: z.enum(EXCHANGE_IDS).default('BINANCE'),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (input.exchange === 'INTERACTIVE_BROKERS') return createInteractiveBrokersWallet(ctx, input);
      return openBinanceWallet(ctx, input);
    }),

  createWithKeyOf: protectedProcedure
    .input(
      z.object({
        sourceWalletId: z.string(),
        name: z.string().min(1).max(255),
        marketType: z.enum(['SPOT', 'FUTURES']),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const source = await walletQueries.getByIdAndUser(input.sourceWalletId, ctx.user.id);
      return openBinanceWalletWithKeyOf(ctx, { source, name: input.name, marketType: input.marketType });
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().min(1).max(255).optional(),
        isActive: z.boolean().optional(),
        agentTradingEnabled: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [existing] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!existing) throw notFound('Wallet');

      const updateData: Partial<typeof wallets.$inferInsert> = {
        updatedAt: new Date(),
      };

      if (input.name !== undefined) updateData.name = input.name;
      if (input.isActive !== undefined) updateData.isActive = input.isActive;
      if (input.agentTradingEnabled !== undefined) updateData.agentTradingEnabled = input.agentTradingEnabled;

      await ctx.db.update(wallets).set(updateData).where(eq(wallets.id, input.id));

      const isBeingDeactivated = input.isActive === false;
      const isBeingReactivated = input.isActive === true && !existing.isActive;
      if (isBeingDeactivated || isBeingReactivated) await autoTradingScheduler.stopAllWatchersForWallet(input.id);

      const [updatedWallet] = await ctx.db
        .select({
          id: wallets.id,
          name: wallets.name,
          currency: wallets.currency,
          initialBalance: wallets.initialBalance,
          currentBalance: wallets.currentBalance,
          isActive: wallets.isActive,
        })
        .from(wallets)
        .where(eq(wallets.id, input.id))
        .limit(1);

      const wsService = getWebSocketService();
      if (wsService && updatedWallet) {
        wsService.emitWalletUpdate(input.id, updatedWallet);
      }

      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string(), leaveExchangePositionsOpen: z.boolean().default(false) }))
    .mutation(async ({ input, ctx }) => {
      const [existing] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!existing) throw notFound('Wallet');

      if (getWalletType(existing) === 'live' && (await hasActiveTradeOrRestingOrder(ctx.db, input.id))) {
        if (!(await doesExchangeRefuseKeyOf(existing))) throw preconditionFailed(LIVE_WALLET_STILL_TRADING);
        if (!input.leaveExchangePositionsOpen) throw refused('EXCHANGE_KEY_REFUSED', LIVE_WALLET_KEY_REFUSED);
      }

      await ctx.db.transaction(async (tx) => {
        await tx.delete(tradeExecutions).where(eq(tradeExecutions.walletId, input.id));
        await tx.delete(orders).where(eq(orders.walletId, input.id));
        await tx.delete(positions).where(eq(positions.walletId, input.id));
        await tx.delete(wallets).where(eq(wallets.id, input.id));
      });

      await stopBackgroundWorkOf(input.id);

      return { success: true };
    }),
});
