import type { DatabaseType } from '../../db/client';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { getDailyIncomeSum, listUnrecordedResults, totalOf } from '../../services/income-events';
import { compareCodeUnits } from '../../utils/compare-code-units';
import { dayKeyInTz } from '../../utils/tz-bucket';
import { areClosedTradesOf, twoDecimals } from './closed-trades';
import { capitalOf } from './wallet-capital';

interface MonthRequest {
  year: number;
  month: number;
  tz: string;
}

interface DayTrades {
  wins: number;
  losses: number;
  closedPositions: number;
  grossProfit: number;
  grossLoss: number;
}

interface DailyPerformance {
  date: string;
  pnl: number;
  pnlPercent: number;
  balanceAtStart: number;
  tradesCount: number;
  wins: number;
  losses: number;
  grossProfit: number;
  grossLoss: number;
}

const NO_TRADES: Readonly<DayTrades> = { wins: 0, losses: 0, closedPositions: 0, grossProfit: 0, grossLoss: 0 };

const countTradesByDay = (trades: Pick<TradeExecution, 'closedAt' | 'pnl'>[], tz: string): Map<string, DayTrades> => {
  const tradesByDay = new Map<string, DayTrades>();
  for (const trade of trades) {
    if (!trade.closedAt) continue;
    const day = dayKeyInTz(trade.closedAt, tz);
    const stats = tradesByDay.get(day) ?? { ...NO_TRADES };
    const pnl = parseFloat(trade.pnl ?? '0');
    stats.closedPositions++;
    if (pnl > 0) {
      stats.wins++;
      stats.grossProfit += pnl;
    } else if (pnl < 0) {
      stats.losses++;
      stats.grossLoss += Math.abs(pnl);
    }
    tradesByDay.set(day, stats);
  }
  return tradesByDay;
};

const readUnrecorded = async (wallet: Wallet, { monthStart, monthEnd, tz }: { monthStart: Date; monthEnd: Date; tz: string }): Promise<{ beforeTheMonth: number[]; byDay: Map<string, number> }> => {
  const beforeTheMonth: number[] = [];
  const byDay = new Map<string, number>();
  for (const result of await listUnrecordedResults(wallet)) {
    if (result.closedAt < monthStart) {
      beforeTheMonth.push(totalOf(result));
      continue;
    }
    if (result.closedAt >= monthEnd) continue;
    const day = dayKeyInTz(result.closedAt, tz);
    byDay.set(day, (byDay.get(day) ?? 0) + totalOf(result));
  }
  return { beforeTheMonth, byDay };
};

export const readDailyPerformance = async (db: DatabaseType, wallet: Wallet, { year, month, tz }: MonthRequest): Promise<DailyPerformance[]> => {
  const owner = { walletId: wallet.id, userId: wallet.userId };
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 1));

  const priorIncome = await getDailyIncomeSum({ ...owner, from: new Date(0), to: monthStart, tz });
  const monthIncome = await getDailyIncomeSum({ ...owner, from: monthStart, to: monthEnd, tz });
  const closedTrades = await db
    .select({ closedAt: tradeExecutions.closedAt, pnl: tradeExecutions.pnl })
    .from(tradeExecutions)
    .where(areClosedTradesOf({ ...owner, from: monthStart, to: monthEnd }));
  const unrecorded = await readUnrecorded(wallet, { monthStart, monthEnd, tz });

  const tradesByDay = countTradesByDay(closedTrades, tz);
  let balance = [...priorIncome.values(), ...unrecorded.beforeTheMonth].reduce((sum, amount) => sum + amount, capitalOf(wallet));

  const days = [...new Set([...monthIncome.keys(), ...tradesByDay.keys()])].sort(compareCodeUnits);
  return days.map((date) => {
    const { closedPositions, wins, losses, grossProfit, grossLoss } = tradesByDay.get(date) ?? NO_TRADES;
    const dailyPnl = (monthIncome.get(date) ?? 0) + (unrecorded.byDay.get(date) ?? 0);
    const balanceAtStart = balance;
    balance += dailyPnl;

    return {
      date,
      pnl: twoDecimals(dailyPnl),
      pnlPercent: balanceAtStart > 0 ? twoDecimals((dailyPnl / balanceAtStart) * 100) : 0,
      balanceAtStart: twoDecimals(balanceAtStart),
      tradesCount: closedPositions,
      wins,
      losses,
      grossProfit: twoDecimals(grossProfit),
      grossLoss: twoDecimals(grossLoss),
    };
  });
};
