import type { DatabaseType } from '../../db/client';
import { tradeExecutions } from '../../db/schema';
import { walletQueries } from '../../services/database/walletQueries';
import { computeMaxDrawdown, listUnrecordedResults, readEquitySteps } from '../../services/income-events';
import { startOfPeriodInTz, type AnalyticsPeriod } from '../../utils/tz-bucket';
import { areClosedTradesOf, percentOf, twoDecimals } from './closed-trades';
import { summarizeDays } from './day-summary';
import { addToBreakdown, sumIncomeBreakdown } from './income-breakdown';
import { averageHoldHours, findStreaks, summarizeResults, summarizeSide, summarizeSymbols } from './trade-summary';
import { capitalOf, readCapital } from './wallet-capital';

interface PerformanceRequest {
  walletId: string;
  userId: string;
  period: AnalyticsPeriod | 'all';
  tz: string;
}

type Days = Awaited<ReturnType<typeof summarizeDays>>;
type Results = ReturnType<typeof summarizeResults>;

interface Performance extends Days, Results, ReturnType<typeof findStreaks> {
  totalTrades: number;
  winRate: number;
  grossPnL: number;
  totalFees: number;
  totalFunding: number;
  netPnL: number;
  totalReturn: number;
  maxDrawdown: number;
  effectiveCapital: number;
  totalDeposits: number;
  totalWithdrawals: number;
  avgTradeDurationHours: number;
  long: ReturnType<typeof summarizeSide>;
  short: ReturnType<typeof summarizeSide>;
  bySymbol: ReturnType<typeof summarizeSymbols>;
}

export const readPerformance = async (db: DatabaseType, { walletId, userId, period, tz }: PerformanceRequest): Promise<Performance> => {
  const periodFrom = period === 'all' ? undefined : startOfPeriodInTz(period, tz);
  const trades = await db
    .select()
    .from(tradeExecutions)
    .where(areClosedTradesOf({ walletId, userId, from: periodFrom }));
  const wallet = await walletQueries.findByIdAndUser(walletId, userId, { throwIfNotFound: false });

  const [recorded, allUnrecorded] = await Promise.all([
    sumIncomeBreakdown({ walletId, userId, from: periodFrom }),
    wallet ? listUnrecordedResults(wallet) : [],
  ]);
  const unrecorded = periodFrom ? allUnrecorded.filter(({ closedAt }) => closedAt >= periodFrom) : allUnrecorded;
  const income = addToBreakdown(recorded, unrecorded);
  const netPnl = income.realizedPnl + income.fees + income.funding;

  const capital = readCapital(wallet);
  const effectiveCapital = capitalOf(wallet);
  const maxDrawdown = wallet
    ? computeMaxDrawdown(await readEquitySteps(wallet), capital.initialBalance, periodFrom?.getTime())
    : 0;

  const results = summarizeResults(trades);
  const days = await summarizeDays({ walletId, userId, tz, periodFrom, wallet, unrecorded });

  return {
    ...results,
    ...days,
    ...findStreaks(trades),
    totalTrades: trades.length,
    winRate: twoDecimals(percentOf(results.winningTrades, trades.length)),
    grossPnL: twoDecimals(income.realizedPnl),
    totalFees: twoDecimals(income.fees),
    totalFunding: twoDecimals(income.funding),
    netPnL: twoDecimals(netPnl),
    avgWin: twoDecimals(results.avgWin),
    avgLoss: twoDecimals(results.avgLoss),
    profitFactor: results.profitFactor === null ? null : twoDecimals(results.profitFactor),
    totalReturn: twoDecimals(percentOf(netPnl, effectiveCapital)),
    largestWin: twoDecimals(results.largestWin),
    largestLoss: twoDecimals(results.largestLoss),
    maxDrawdown: twoDecimals(maxDrawdown),
    effectiveCapital: twoDecimals(effectiveCapital),
    totalDeposits: twoDecimals(capital.totalDeposits),
    totalWithdrawals: twoDecimals(capital.totalWithdrawals),
    avgTradeDurationHours: twoDecimals(averageHoldHours(trades)),
    long: summarizeSide(trades, 'LONG'),
    short: summarizeSide(trades, 'SHORT'),
    bySymbol: summarizeSymbols(trades),
    dayWinRate: twoDecimals(days.dayWinRate),
    avgProfitPerDay: twoDecimals(days.avgProfitPerDay),
    avgLossPerDay: twoDecimals(days.avgLossPerDay),
  };
};
