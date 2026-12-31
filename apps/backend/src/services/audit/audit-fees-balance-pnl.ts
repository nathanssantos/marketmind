import { sleep } from '@marketmind/utils';
import { TIME_MS } from '@marketmind/types';
import { and, eq, gte } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, wallets } from '../../db/schema';
import { binanceApiCache } from '../binance/binance-api-cache';
import { getAllTradeFeesForPosition } from '../binance/binance-futures-client';
import { isStoredWithoutConversion, quoteAssetOfFuturesSymbol, storedEntryFeeInQuoteAsset, type FeeAsPaid } from '../wallets/commission-in-quote-asset';
import { recomputeExecutionAccumulatedFunding } from '../income-events/matcher';
import { logger } from '../../logging/logger';
import type { AuditContext, TradeExecutionRecord } from './audit-types';
import { FEES_DELTA_THRESHOLD, BALANCE_DELTA_THRESHOLD, FEES_AUDIT_CAP, FEES_AUDIT_DAYS, FEES_RATE_LIMIT_MS } from './audit-types';

const correctedFee = ({ storedFee, realFee, feeAsPaid }: { storedFee: number; realFee: number; feeAsPaid?: FeeAsPaid }): number => {
  const wasPaidInBnb = feeAsPaid !== undefined && feeAsPaid.inBnb > 0;
  return wasPaidInBnb && !isStoredWithoutConversion(storedFee, feeAsPaid) ? storedFee : realFee;
};

const readAccumulatedFunding = async ({ id, accumulatedFunding }: TradeExecutionRecord): Promise<number> => {
  const [refreshed] = await db
    .select({ accumulatedFunding: tradeExecutions.accumulatedFunding })
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, id))
    .limit(1);
  return parseFloat(refreshed?.accumulatedFunding ?? accumulatedFunding ?? '0');
};

const pnlPercentOnMargin = ({ entryPrice, exitPrice, quantity, leverage }: TradeExecutionRecord, pnl: number): number => {
  const marginValue = (parseFloat(entryPrice) * parseFloat(quantity)) / (leverage ?? 1);
  return parseFloat(exitPrice ?? '0') > 0 && marginValue > 0 ? (pnl / marginValue) * 100 : 0;
};

const correctFeesOf = async ({ wallet, dryRun, client }: AuditContext, exec: TradeExecutionRecord, closedAt: Date): Promise<boolean> => {
  const realFees = await getAllTradeFeesForPosition({
    client,
    symbol: exec.symbol,
    side: exec.side,
    openedAt: exec.openedAt.getTime(),
    closedAt: closedAt.getTime(),
  });

  if (!realFees || realFees.isEntryFeePartial || realFees.isExitFeePartial) return false;

  const dbEntryFee = storedEntryFeeInQuoteAsset(exec);
  const dbExitFee = parseFloat(exec.exitFee ?? '0');
  const newEntryFee = correctedFee({ storedFee: dbEntryFee, realFee: realFees.entryFee, feeAsPaid: realFees.entryFeeAsPaid });
  const newExitFee = correctedFee({ storedFee: dbExitFee, realFee: realFees.exitFee, feeAsPaid: realFees.exitFeeAsPaid });
  const entryFeeDelta = Math.abs(newEntryFee - dbEntryFee);
  const exitFeeDelta = Math.abs(newExitFee - dbExitFee);

  const accumulatedFunding = await readAccumulatedFunding(exec);
  const fundingDelta = Math.abs(accumulatedFunding - parseFloat(exec.accumulatedFunding ?? '0'));

  if (
    entryFeeDelta <= FEES_DELTA_THRESHOLD &&
    exitFeeDelta <= FEES_DELTA_THRESHOLD &&
    fundingDelta <= FEES_DELTA_THRESHOLD
  ) return false;

  const newTotalFees = newEntryFee + newExitFee;
  const newPnl = realFees.realizedPnl - newTotalFees + accumulatedFunding;
  const newPnlPercent = pnlPercentOnMargin(exec, newPnl);
  logger.info(
    {
      walletId: wallet.id,
      executionId: exec.id,
      symbol: exec.symbol,
      dryRun,
      stored: {
        entryFee: exec.entryFee,
        exitFee: exec.exitFee,
        commissionAsset: exec.commissionAsset,
        accumulatedFunding: exec.accumulatedFunding,
        pnl: exec.pnl,
      },
      corrected: {
        entryFee: newEntryFee,
        exitFee: newExitFee,
        commissionAsset: quoteAssetOfFuturesSymbol(exec.symbol),
        accumulatedFunding,
        pnl: newPnl,
      },
    },
    '[startup-audit] Fee or funding discrepancy detected — correcting'
  );

  if (!dryRun) {
    await db
      .update(tradeExecutions)
      .set({
        entryFee: newEntryFee.toString(),
        commissionAsset: quoteAssetOfFuturesSymbol(exec.symbol),
        exitFee: newExitFee.toString(),
        fees: newTotalFees.toString(),
        pnl: newPnl.toString(),
        pnlPercent: newPnlPercent.toString(),
        updatedAt: new Date(),
      })
      .where(eq(tradeExecutions.id, exec.id));
  }

  return true;
};

export async function auditFees(ctx: AuditContext): Promise<void> {
  const { wallet, dryRun, summary, feesCap, feesDays, feesRateMs } = ctx;

  const cap = feesCap ?? FEES_AUDIT_CAP;
  const days = feesDays ?? FEES_AUDIT_DAYS;
  const rateMs = feesRateMs ?? FEES_RATE_LIMIT_MS;
  const cutoff = new Date(Date.now() - days * TIME_MS.DAY);
  const recentClosed = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, wallet.id),
        eq(tradeExecutions.status, 'closed'),
        eq(tradeExecutions.marketType, 'FUTURES'),
        gte(tradeExecutions.closedAt, cutoff)
      )
    );

  const feesAuditCandidates = recentClosed.slice(0, cap);
  for (const exec of feesAuditCandidates) {
    if (!exec.closedAt) continue;
    if (binanceApiCache.isBanned()) break;

    if (!dryRun) await recomputeExecutionAccumulatedFunding(exec.id);

    await sleep(rateMs);

    if (await correctFeesOf(ctx, exec, exec.closedAt)) summary.fixed++;
  }
}

export async function auditBalance(ctx: AuditContext): Promise<void> {
  const { wallet, dryRun, summary, dbOpenExecutions, accountInfo } = ctx;

  const dbBalance = parseFloat(wallet.currentBalance ?? '0');
  const exchangeTotalWalletBalance = parseFloat(accountInfo.totalWalletBalance);
  const exchangeAvailableBalance = parseFloat(accountInfo.availableBalance);
  const hasOpenPositions = dbOpenExecutions.length > 0;
  const exchangeBalance = hasOpenPositions ? exchangeTotalWalletBalance : exchangeAvailableBalance;
  const balanceDelta = Math.abs(dbBalance - exchangeBalance);

  if (balanceDelta > BALANCE_DELTA_THRESHOLD) {
    logger.info(
      { walletId: wallet.id, dbBalance, exchangeBalance, exchangeTotalWalletBalance, exchangeAvailableBalance, balanceDelta, hasOpenPositions },
      '[startup-audit] Balance discrepancy detected — syncing to exchange value'
    );

    if (!dryRun) {
      await db
        .update(wallets)
        .set({
          currentBalance: exchangeBalance.toString(),
          totalWalletBalance: exchangeTotalWalletBalance.toString(),
          updatedAt: new Date(),
        })
        .where(eq(wallets.id, wallet.id));
      wallet.currentBalance = exchangeBalance.toString();
    }

    summary.fixed++;
    logger.info(
      { walletId: wallet.id, oldBalance: dbBalance.toFixed(4), newBalance: exchangeBalance.toFixed(4), delta: balanceDelta.toFixed(4), dryRun },
      '[startup-audit] Balance synced'
    );
  }
}
