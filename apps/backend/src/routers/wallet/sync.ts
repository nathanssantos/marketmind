import { DEFAULT_CURRENCY } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { wallets } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-client';
import { walletQueries } from '../../services/database/walletQueries';
import { refreshSpotWalletBalance } from '../../services/spot/spot-wallet-balance';
import { syncSpotOrders } from '../../services/spot/sync-spot-orders';
import { isLiveBinanceSpotWallet } from '../../services/wallets/wallet-snapshot';
import { protectedProcedure, router } from '../../trpc';
import { serializeError } from '../../utils/errors';
import { internalServerError } from '../../utils/trpc-errors';
import { syncExchangeBalance } from './sync-exchange-balance';

interface FullAudit {
  success: boolean;
  incomeFetched: number;
  incomeInserted: number;
  auditFixed: number;
  auditWarnings: string[];
  message?: string;
}

const NOTHING_AUDITED: FullAudit = { success: true, incomeFetched: 0, incomeInserted: 0, auditFixed: 0, auditWarnings: [] };

export const walletSyncRouter = router({
  syncBalance: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.id, ctx.user.id);
      const currency = wallet.currency ?? DEFAULT_CURRENCY;
      if (isPaperWallet(wallet)) return { currentBalance: wallet.currentBalance ?? '0', currency, walletType: 'paper' as const };

      try {
        if (isLiveBinanceSpotWallet(wallet)) {
          const balance = await refreshSpotWalletBalance(wallet);
          return { ...balance, currency, walletType: wallet.walletType, debug: {} };
        }

        const { debug, ...balance } = await syncExchangeBalance(ctx.db, wallet);
        return { ...balance, currency, walletType: wallet.walletType, debug };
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
      const wallet = await walletQueries.getByIdAndUser(input.id, ctx.user.id);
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

  fullResyncIncome: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.id, ctx.user.id);
      if (isPaperWallet(wallet)) return { success: true, fetched: 0, inserted: 0, message: 'Paper wallet — no income to sync' };

      try {
        const { syncWalletIncome } = await import('../../services/income-events');
        const { fetched, inserted, linked } = await syncWalletIncome(wallet, { startTime: 0 });
        return { success: true, fetched, inserted, linked };
      } catch (error) {
        throw internalServerError(`Failed to backfill income: ${serializeError(error)}`, error);
      }
    }),

  runFullAudit: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input, ctx }): Promise<FullAudit> => {
      const wallet = await walletQueries.getByIdAndUser(input.id, ctx.user.id);
      if (isPaperWallet(wallet)) return { ...NOTHING_AUDITED, message: 'Paper wallet — nothing to reconcile' };

      try {
        if (isLiveBinanceSpotWallet(wallet)) {
          await syncSpotOrders(wallet);
          await refreshSpotWalletBalance(wallet);
          return NOTHING_AUDITED;
        }

        const { syncWalletIncome } = await import('../../services/income-events');
        const income = await syncWalletIncome(wallet, { startTime: 0 });

        const { runStartupAudit } = await import('../../services/startup-audit');
        const [audit] = await runStartupAudit({ walletId: wallet.id });

        return {
          success: true,
          incomeFetched: income.fetched,
          incomeInserted: income.inserted,
          auditFixed: audit?.fixed ?? 0,
          auditWarnings: audit?.warnings ?? [],
        };
      } catch (error) {
        throw internalServerError(`Full audit failed: ${serializeError(error)}`, error);
      }
    }),
});
