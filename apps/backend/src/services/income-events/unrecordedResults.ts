import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { PNL_CONTRIBUTING_TYPES } from '../../constants/income-types';
import { db } from '../../db';
import { incomeEvents, tradeExecutions, type Wallet } from '../../db/schema';
import { isPaperWallet } from '../binance/binance-client';
import { CLOCK_DIFFERENCE_MS } from './matcher';
import type { EquityStep } from './maxDrawdown';

const SMALLEST_AMOUNT = 0.00000001;
const MS_PER_SECOND = 1000;

export interface UnrecordedResult {
  executionId: string;
  closedAt: Date;
  realizedPnl: number;
  fees: number;
  funding: number;
}

export const totalOf = ({ realizedPnl, fees, funding }: Pick<UnrecordedResult, 'realizedPnl' | 'fees' | 'funding'>): number =>
  realizedPnl + fees + funding;

const closeRecordedOutsideTheTrade = sql`exists (
  select 1 from income_events close_event
  left join trade_executions linked_trade on linked_trade.id = close_event.execution_id
  where close_event.wallet_id = ${tradeExecutions.walletId}
    and close_event.symbol = ${tradeExecutions.symbol}
    and close_event.income_type = 'REALIZED_PNL'
    and (linked_trade.id is null or linked_trade.status = 'cancelled')
    and close_event.income_time between (${tradeExecutions.openedAt} at time zone 'UTC') - make_interval(secs => ${CLOCK_DIFFERENCE_MS / MS_PER_SECOND})
      and (${tradeExecutions.closedAt} at time zone 'UTC') + make_interval(secs => ${CLOCK_DIFFERENCE_MS / MS_PER_SECOND})
)`;

export const listUnrecordedResults = async (wallet: Wallet): Promise<UnrecordedResult[]> => {
  const recordedAmount = (type: (typeof PNL_CONTRIBUTING_TYPES)[number]) =>
    sql<string>`coalesce(sum(${incomeEvents.amount}) filter (where ${incomeEvents.incomeType} = ${type}), 0)`;

  const rows = await db
    .select({
      executionId: tradeExecutions.id,
      closedAt: tradeExecutions.closedAt,
      pnl: tradeExecutions.pnl,
      paidFees: tradeExecutions.fees,
      accumulatedFunding: tradeExecutions.accumulatedFunding,
      recordedPnl: recordedAmount('REALIZED_PNL'),
      recordedFees: recordedAmount('COMMISSION'),
      recordedFunding: recordedAmount('FUNDING_FEE'),
      closesRecorded: sql<string>`count(${incomeEvents.id}) filter (where ${incomeEvents.incomeType} = 'REALIZED_PNL')`,
    })
    .from(tradeExecutions)
    .leftJoin(incomeEvents, and(eq(incomeEvents.executionId, tradeExecutions.id), inArray(incomeEvents.incomeType, [...PNL_CONTRIBUTING_TYPES])))
    .where(and(
      eq(tradeExecutions.walletId, wallet.id),
      eq(tradeExecutions.userId, wallet.userId),
      eq(tradeExecutions.status, 'closed'),
      isNotNull(tradeExecutions.exitPrice),
      isNotNull(tradeExecutions.closedAt),
      sql`not ${closeRecordedOutsideTheTrade}`,
    ))
    .groupBy(tradeExecutions.id);

  return rows
    .filter(({ closesRecorded }) => isPaperWallet(wallet) || Number(closesRecorded) === 0)
    .flatMap((row) => {
      const { closedAt } = row;
      if (!closedAt) return [];
      const paidFees = Number(row.paidFees ?? 0);
      const funding = Number(row.accumulatedFunding ?? 0);
      return [{
        executionId: row.executionId,
        closedAt,
        realizedPnl: Number(row.pnl ?? 0) + paidFees - funding - Number(row.recordedPnl),
        fees: -paidFees - Number(row.recordedFees),
        funding: funding - Number(row.recordedFunding),
      }];
    })
    .filter((result) => Math.abs(totalOf(result)) > SMALLEST_AMOUNT);
};

export const toEquityPoints = (results: UnrecordedResult[]): EquityStep[] =>
  results.flatMap(({ closedAt, realizedPnl, fees, funding }) => {
    const time = closedAt.getTime();
    return [
      { time, delta: realizedPnl, incomeType: 'REALIZED_PNL' as const },
      { time, delta: fees, incomeType: 'COMMISSION' as const },
      { time, delta: funding, incomeType: 'FUNDING_FEE' as const },
    ].filter(({ delta }) => delta !== 0);
  });
