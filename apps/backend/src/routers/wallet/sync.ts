import { DEFAULT_CURRENCY } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { wallets, tradeExecutions } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-client';
import { getFuturesClient, getSpotClient } from '../../exchange';
import { createBinanceFuturesClient, getPositions as getFuturesPositions } from '../../services/binance/binance-futures-client';
import { refreshSpotWalletBalance } from '../../services/spot/spot-wallet-balance';
import { syncSpotOrders } from '../../services/spot/sync-spot-orders';
import { isLiveBinanceSpotWallet } from '../../services/wallets/wallet-snapshot';
import { getWebSocketService } from '../../services/websocket';
import { logger } from '../../logging/logger';
import { protectedProcedure, router } from '../../trpc';
import { serializeError } from '../../utils/errors';
import { internalServerError, notFound } from '../../utils/trpc-errors';

export const walletSyncRouter = router({
  syncBalance: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const [wallet] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!wallet) throw notFound('Wallet');

      if (isPaperWallet(wallet)) {
        return {
          currentBalance: wallet.currentBalance ?? '0',
          currency: wallet.currency ?? DEFAULT_CURRENCY,
          walletType: 'paper' as const,
        };
      }

      try {
        if (isLiveBinanceSpotWallet(wallet)) {
          const balance = await refreshSpotWalletBalance(wallet);
          return { ...balance, currency: wallet.currency ?? DEFAULT_CURRENCY, walletType: wallet.walletType, debug: {} };
        }

        let currentBalance = 0;
        let debugInfo: Record<string, string> = {};

        let walletBalance = 0;

        if (wallet.marketType === 'FUTURES') {
          const client = getFuturesClient(wallet);
          const accountInfo = await client.getAccountInfo();
          const usdtAsset = accountInfo.assets?.find((a) => a.asset === 'USDT');
          currentBalance = usdtAsset?.marginBalance
            ? parseFloat(String(usdtAsset.marginBalance))
            : 0;
          walletBalance = usdtAsset?.walletBalance
            ? parseFloat(String(usdtAsset.walletBalance))
            : 0;

          debugInfo = {
            totalWalletBalance: String(accountInfo.totalWalletBalance ?? '0'),
            totalUnrealizedProfit: String(accountInfo.totalUnrealizedProfit ?? '0'),
            totalMarginBalance: String(accountInfo.totalMarginBalance ?? '0'),
            availableBalance: String(accountInfo.availableBalance ?? '0'),
            usdtWalletBalance: String(usdtAsset?.walletBalance ?? '0'),
            usdtUnrealizedProfit: String(usdtAsset?.unrealizedProfit ?? '0'),
            usdtMarginBalance: String(usdtAsset?.marginBalance ?? '0'),
            storedInitialBalance: wallet.initialBalance ?? '0',
          };

        } else {
          const client = getSpotClient(wallet);
          const accountInfo = await client.getAccountInfo();
          const usdtBalance = accountInfo.balances?.find((b) => b.asset === 'USDT');
          currentBalance = usdtBalance?.free
            ? parseFloat(usdtBalance.free.toString())
            : 0;
          walletBalance = currentBalance;
        }

        await ctx.db
          .update(wallets)
          .set({
            currentBalance: currentBalance.toString(),
            totalWalletBalance: walletBalance > 0 ? walletBalance.toString() : null,
            updatedAt: new Date(),
          })
          .where(eq(wallets.id, input.id));

        if (wallet.marketType === 'FUTURES') {
          try {
            const binanceClient = createBinanceFuturesClient(wallet);
            const exchangePositions = await getFuturesPositions(binanceClient);

            const openExecutions = await ctx.db
              .select({ id: tradeExecutions.id, symbol: tradeExecutions.symbol })
              .from(tradeExecutions)
              .where(
                and(
                  eq(tradeExecutions.walletId, input.id),
                  eq(tradeExecutions.status, 'open'),
                  eq(tradeExecutions.marketType, 'FUTURES'),
                )
              );

            for (const exec of openExecutions) {
              const pos = exchangePositions.find((p) => p.symbol === exec.symbol);
              if (!pos) continue;
              await ctx.db
                .update(tradeExecutions)
                .set({ liquidationPrice: pos.liquidationPrice })
                .where(eq(tradeExecutions.id, exec.id));
            }
          } catch (e) {
            logger.warn({ error: e }, 'Failed to sync liquidation prices');
          }
        }

        const wsService = getWebSocketService();
        if (wsService) {
          wsService.emitWalletUpdate(input.id, {
            id: wallet.id,
            name: wallet.name,
            currentBalance: currentBalance.toString(),
            totalWalletBalance: walletBalance > 0 ? walletBalance.toString() : null,
          });
        }

        return {
          currentBalance: currentBalance.toString(),
          totalWalletBalance: walletBalance > 0 ? walletBalance.toString() : null,
          currency: wallet.currency ?? DEFAULT_CURRENCY,
          walletType: wallet.walletType,
          debug: debugInfo,
        };
      } catch (error) {
        throw internalServerError(
          `Failed to sync balance from Binance ${wallet.walletType}: ${serializeError(error)}`,
          error,
        );
      }
    }),

  syncTransfers: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const [wallet] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!wallet) throw notFound('Wallet');

      if (isPaperWallet(wallet)) {
        return {
          success: true,
          totalDeposits: '0',
          totalWithdrawals: '0',
          message: 'Paper wallet - no transfers to sync',
        };
      }

      try {
        const { syncWalletIncome } = await import('../../services/income-events');
        await syncWalletIncome(wallet);

        const [updatedWallet] = await ctx.db
          .select({
            totalDeposits: wallets.totalDeposits,
            totalWithdrawals: wallets.totalWithdrawals,
          })
          .from(wallets)
          .where(eq(wallets.id, wallet.id))
          .limit(1);

        return {
          success: true,
          totalDeposits: updatedWallet?.totalDeposits ?? '0',
          totalWithdrawals: updatedWallet?.totalWithdrawals ?? '0',
          walletsProcessed: 1,
        };
      } catch (error) {
        throw internalServerError(`Failed to sync transfers: ${serializeError(error)}`, error);
      }
    }),

  // Force a full re-sync of income events from wallet creation (or
  // 6 months ago, whichever is more recent — Binance's API horizon).
  // Use this to backfill wallets that were originally synced under the
  // old 30-day cap. Idempotent: re-running it just re-fetches the same
  // pages and `onConflictDoNothing` skips already-stored rows.
  fullResyncIncome: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const [wallet] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!wallet) throw notFound('Wallet');

      if (isPaperWallet(wallet)) {
        return { success: true, fetched: 0, inserted: 0, message: 'Paper wallet — no income to sync' };
      }

      try {
        const { syncWalletIncome } = await import('../../services/income-events');
        // Override `lastSynced` by passing startTime=0 — sync code clamps
        // to (now - 6mo) horizon, so we don't ask Binance for ancient
        // data it doesn't retain anyway.
        const result = await syncWalletIncome(wallet, { startTime: 0 });
        return {
          success: true,
          fetched: result.fetched,
          inserted: result.inserted,
          linked: result.linked,
        };
      } catch (error) {
        throw internalServerError(`Failed to backfill income: ${serializeError(error)}`, error);
      }
    }),

  /**
   * Comprehensive Binance reconciliation. Single mutation the user
   * can trigger from the wallet card to bring everything 100% in
   * sync with Binance:
   *
   *   1. `syncWalletIncome({ startTime: 0 })` — full income backfill,
   *      catches REALIZED_PNL / COMMISSION / FUNDING / TRANSFER rows
   *      that the dedup key may have dropped before v1.5's
   *      `(wallet_id, binance_tran_id, income_type)` widening.
   *   2. `runStartupAudit({ walletId })` — runs the same five checks
   *      that fire at server boot: positions reconcile, pending
   *      orphan cleanup, protection-order ID alignment, fee/pnl
   *      correction, balance sync. Each check writes its own
   *      row-level fixes; `summary.fixed` aggregates the count.
   *
   * Returns a single summary the renderer can show in a toast.
   */
  runFullAudit: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const [wallet] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!wallet) throw notFound('Wallet');

      if (isPaperWallet(wallet)) {
        return {
          success: true,
          incomeFetched: 0,
          incomeInserted: 0,
          auditFixed: 0,
          auditWarnings: [] as string[],
          message: 'Paper wallet — nothing to reconcile',
        };
      }

      try {
        if (isLiveBinanceSpotWallet(wallet)) {
          await syncSpotOrders(wallet);
          await refreshSpotWalletBalance(wallet);
          return { success: true, incomeFetched: 0, incomeInserted: 0, auditFixed: 0, auditWarnings: [] as string[] };
        }

        const { syncWalletIncome } = await import('../../services/income-events');
        const incomeResult = await syncWalletIncome(wallet, { startTime: 0 });

        const { runStartupAudit } = await import('../../services/startup-audit');
        const auditSummaries = await runStartupAudit({ walletId: wallet.id });
        const auditSummary = auditSummaries[0];

        return {
          success: true,
          incomeFetched: incomeResult.fetched,
          incomeInserted: incomeResult.inserted,
          auditFixed: auditSummary?.fixed ?? 0,
          auditWarnings: auditSummary?.warnings ?? [],
        };
      } catch (error) {
        throw internalServerError(`Full audit failed: ${serializeError(error)}`, error);
      }
    }),
});
