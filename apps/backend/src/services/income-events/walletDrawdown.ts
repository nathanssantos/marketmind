import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { getEquityCurvePoints } from './dailyAggregate';
import { computeDrawdown, EQUITY_CURVE_TYPES, type EquityStep } from './maxDrawdown';

const listClosedTradeResults = async (walletId: string): Promise<EquityStep[]> => {
  const trades = await db
    .select({ closedAt: tradeExecutions.closedAt, pnl: tradeExecutions.pnl })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'closed'), isNotNull(tradeExecutions.closedAt)));

  return trades.map(({ closedAt, pnl }) => ({ time: closedAt!.getTime(), delta: Number(pnl ?? 0), incomeType: 'REALIZED_PNL' }));
};

export const getWalletDrawdownPercent = async (wallet: Wallet): Promise<number> => {
  const income = await getEquityCurvePoints({
    walletId: wallet.id, userId: wallet.userId, from: wallet.createdAt, to: new Date(), types: EQUITY_CURVE_TYPES,
  });
  const hasResults = income.some(({ incomeType }) => incomeType !== 'TRANSFER');
  const steps = hasResults
    ? income
    : [...income, ...(await listClosedTradeResults(wallet.id))].sort((a, b) => a.time - b.time);

  return computeDrawdown(steps, Number(wallet.initialBalance ?? 0)).current;
};
