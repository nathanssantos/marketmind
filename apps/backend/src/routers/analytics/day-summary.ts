import type { Wallet } from '../../db/schema';
import { getDailyIncomeSum, totalOf, type listUnrecordedResults } from '../../services/income-events';
import { countCalendarDays, dayKeyInTz } from '../../utils/tz-bucket';
import { averageOf } from './closed-trades';
import { readFirstIncomeTime } from './income-breakdown';

type UnrecordedResult = Awaited<ReturnType<typeof listUnrecordedResults>>[number];

interface DaySummaryRequest {
  walletId: string;
  userId: string;
  tz: string;
  periodFrom: Date | undefined;
  wallet: Wallet | null;
  unrecorded: UnrecordedResult[];
}

interface DaySummary {
  winningDays: number;
  losingDays: number;
  breakevenDays: number;
  totalDaysInRange: number;
  dayWinRate: number;
  avgProfitPerDay: number;
  avgLossPerDay: number;
}

const EPOCH = new Date(0);

const earliestOf = (first: Date, others: (Date | null | undefined)[]): Date =>
  others.reduce<Date>((earliest, date) => (date && date < earliest ? date : earliest), first);

export const summarizeDays = async ({ walletId, userId, tz, periodFrom, wallet, unrecorded }: DaySummaryRequest): Promise<DaySummary> => {
  const now = new Date();
  const historyStart = earliestOf(now, [await readFirstIncomeTime(walletId), wallet?.createdAt]);
  const rangeStart = periodFrom && periodFrom > historyStart ? periodFrom : historyStart;

  const incomeByDay = await getDailyIncomeSum({ walletId, userId, from: periodFrom ?? EPOCH, to: now, tz });
  for (const result of unrecorded) {
    const day = dayKeyInTz(result.closedAt, tz);
    incomeByDay.set(day, (incomeByDay.get(day) ?? 0) + totalOf(result));
  }

  const totals = [...incomeByDay.values()];
  const profits = totals.filter((total) => total > 0);
  const losses = totals.filter((total) => total < 0);
  const totalDaysInRange = countCalendarDays(rangeStart, now, tz);
  return {
    winningDays: profits.length,
    losingDays: losses.length,
    breakevenDays: Math.max(0, totalDaysInRange - profits.length - losses.length),
    totalDaysInRange,
    dayWinRate: (profits.length / totalDaysInRange) * 100,
    avgProfitPerDay: averageOf(profits.reduce((sum, total) => sum + total, 0), profits.length),
    avgLossPerDay: averageOf(losses.reduce((sum, total) => sum + Math.abs(total), 0), losses.length),
  };
};
