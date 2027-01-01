import { DEFAULT_CURRENCY } from '@marketmind/types';
import { and, eq, gte, min, sql } from 'drizzle-orm';
import { db } from '../../db';
import { incomeEvents } from '../../db/schema';

export interface IncomeBreakdown {
  realizedPnl: number;
  fees: number;
  funding: number;
}

const PART_OF_INCOME_TYPE = new Map<string, keyof IncomeBreakdown>([
  ['REALIZED_PNL', 'realizedPnl'],
  ['COMMISSION', 'fees'],
  ['FUNDING_FEE', 'funding'],
]);

export const sumIncomeBreakdown = async ({ walletId, userId, from }: { walletId: string; userId: string; from?: Date }): Promise<IncomeBreakdown> => {
  const rows = await db
    .select({
      incomeType: incomeEvents.incomeType,
      total: sql<string>`COALESCE(SUM(${incomeEvents.amount}), 0)`,
    })
    .from(incomeEvents)
    .where(and(
      eq(incomeEvents.walletId, walletId),
      eq(incomeEvents.userId, userId),
      eq(incomeEvents.asset, DEFAULT_CURRENCY),
      sql`${incomeEvents.incomeType} IN ('REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE')`,
      from ? gte(incomeEvents.incomeTime, from) : undefined,
    ))
    .groupBy(incomeEvents.incomeType);

  const breakdown: IncomeBreakdown = { realizedPnl: 0, fees: 0, funding: 0 };
  for (const { incomeType, total } of rows) {
    const part = PART_OF_INCOME_TYPE.get(incomeType);
    if (part) breakdown[part] = parseFloat(total);
  }
  return breakdown;
};

export const addToBreakdown = (recorded: IncomeBreakdown, unrecorded: IncomeBreakdown[]): IncomeBreakdown =>
  unrecorded.reduce(
    (sum, { realizedPnl, fees, funding }) => ({ realizedPnl: sum.realizedPnl + realizedPnl, fees: sum.fees + fees, funding: sum.funding + funding }),
    recorded,
  );

export const readFirstIncomeTime = async (walletId: string): Promise<Date | null> => {
  const [first] = await db.select({ time: min(incomeEvents.incomeTime) }).from(incomeEvents).where(eq(incomeEvents.walletId, walletId));
  return first?.time ?? null;
};
