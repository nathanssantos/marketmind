import { and, eq, gte, lt, inArray, sql, asc, type SQL } from 'drizzle-orm';
import { db } from '../../db';
import { incomeEvents } from '../../db/schema';
import {
  PNL_CONTRIBUTING_TYPES,
  type IncomeType,
} from '../../constants/income-types';

export interface DailyIncomeQuery {
  walletId: string;
  userId: string;
  from: Date;
  to: Date;
  tz?: string;
  types?: readonly IncomeType[];
  asset?: string;
}

const isIncomeOf = ({ walletId, userId, from, to, types = PNL_CONTRIBUTING_TYPES, asset = 'USDT' }: DailyIncomeQuery): SQL | undefined =>
  and(
    eq(incomeEvents.walletId, walletId),
    eq(incomeEvents.userId, userId),
    eq(incomeEvents.asset, asset),
    gte(incomeEvents.incomeTime, from),
    lt(incomeEvents.incomeTime, to),
    inArray(incomeEvents.incomeType, [...types]),
  );

export const getDailyIncomeSum = async (query: DailyIncomeQuery): Promise<Map<string, number>> => {
  const tz = query.tz ?? 'UTC';
  const rows = await db
    .select({
      day: sql<string>`TO_CHAR(${incomeEvents.incomeTime} AT TIME ZONE ${tz}, 'YYYY-MM-DD')`.as('day'),
      total: sql<string>`COALESCE(SUM(${incomeEvents.amount}), 0)`,
    })
    .from(incomeEvents)
    .where(isIncomeOf(query))
    .groupBy(sql`1`);

  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.day, parseFloat(row.total));
  }
  return map;
};


export interface EquityCurvePoint {
  time: number;
  cumulative: number;
  delta: number;
  incomeType: IncomeType;
}

export const getEquityCurvePoints = async (query: DailyIncomeQuery): Promise<EquityCurvePoint[]> => {
  const rows = await db
    .select({
      time: incomeEvents.incomeTime,
      amount: incomeEvents.amount,
      incomeType: incomeEvents.incomeType,
    })
    .from(incomeEvents)
    .where(isIncomeOf(query))
    .orderBy(asc(incomeEvents.incomeTime));

  let cumulative = 0;
  return rows.map((row) => {
    const delta = parseFloat(row.amount);
    cumulative += delta;
    return {
      time: row.time.getTime(),
      cumulative,
      delta,
      incomeType: row.incomeType,
    };
  });
};
