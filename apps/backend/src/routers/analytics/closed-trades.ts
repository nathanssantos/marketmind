import { and, eq, gte, isNotNull, lt, type SQL } from 'drizzle-orm';
import { tradeExecutions, type TradeExecution } from '../../db/schema';

interface ClosedTradesQuery {
  walletId: string;
  userId: string;
  from?: Date;
  to?: Date;
}

export const areClosedTradesOf = ({ walletId, userId, from, to }: ClosedTradesQuery): SQL | undefined =>
  and(
    eq(tradeExecutions.walletId, walletId),
    eq(tradeExecutions.userId, userId),
    eq(tradeExecutions.status, 'closed'),
    isNotNull(tradeExecutions.exitPrice),
    from ? gte(tradeExecutions.closedAt, from) : undefined,
    to ? lt(tradeExecutions.closedAt, to) : undefined,
  );

export const pnlOf = ({ pnl }: Pick<TradeExecution, 'pnl'>): number => (pnl ? parseFloat(pnl) : 0);

export const twoDecimals = (value: number): number => parseFloat(value.toFixed(2));

export const percentOf = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

export const averageOf = (sum: number, count: number): number => (count > 0 ? sum / count : 0);
