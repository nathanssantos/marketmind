import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import { incomeEvents, tradeExecutions } from '../../db/schema';
import { PNL_CONTRIBUTING_TYPES, type IncomeType } from '../../constants/income-types';

const STATUSES_OF_HELD_TRADES = ['open', 'closed'];
export const CLOCK_DIFFERENCE_MS = 5_000;
const RELINK_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface LinkIncomeToExecutionInput {
  walletId: string;
  symbol: string;
  incomeType: IncomeType;
  incomeTime: Date;
  binanceTranId: number;
}

/**
 * Recomputes `tradeExecutions.accumulatedFunding` for a given execution
 * from the sum of FUNDING_FEE income events that fall within the
 * execution's open/close window (matched by wallet + symbol + time,
 * NOT by `executionId` — the linker's executionId is a useful index
 * but ambiguous when multiple executions on the same symbol overlap,
 * because the linker picks "first execution by openedAt" greedily).
 *
 * Time-window match is authoritative: Binance issues funding fees at
 * known cadence (every 8h on futures), each event has a precise
 * `incomeTime`, and an execution that was open across a funding tick
 * was charged that tick. As long as one position per (wallet, symbol)
 * is open at a time (one-way mode) this is exact; in hedge mode it
 * still gives the correct sum but may apportion across overlapping
 * positions sub-optimally.
 *
 * Refuses to overwrite a non-zero `accumulatedFunding` with zero —
 * if the time-window query returns 0 income rows, the previously
 * stored value is left intact. This protects against erasing funding
 * that was set by an older / different path before the income-event
 * sync caught up.
 *
 * Exported for audit scripts and the user-stream link path.
 */
export const recomputeExecutionAccumulatedFunding = async (executionId: string): Promise<void> => {
  const [exec] = await db
    .select({
      walletId: tradeExecutions.walletId,
      symbol: tradeExecutions.symbol,
      openedAt: tradeExecutions.openedAt,
      closedAt: tradeExecutions.closedAt,
      currentFunding: tradeExecutions.accumulatedFunding,
    })
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, executionId))
    .limit(1);

  if (!exec) return;

  const closedAt = exec.closedAt ?? new Date();
  const [row] = await db
    .select({
      total: sql<string>`COALESCE(SUM(${incomeEvents.amount}::numeric), 0)::text`,
      cnt: sql<string>`COUNT(*)::text`,
    })
    .from(incomeEvents)
    .where(
      and(
        eq(incomeEvents.walletId, exec.walletId),
        eq(incomeEvents.symbol, exec.symbol),
        eq(incomeEvents.incomeType, 'FUNDING_FEE'),
        sql`${incomeEvents.incomeTime} >= ${exec.openedAt}`,
        sql`${incomeEvents.incomeTime} <= ${closedAt}`,
      ),
    );

  const count = parseInt(row?.cnt ?? '0', 10);
  // No linked / windowed events found — don't clobber any existing
  // value. Either income hasn't synced yet, or the position closed
  // outside any funding tick.
  if (count === 0) return;

  const funding = row?.total ?? '0';
  const fundingNotInTheResult = sql`(${funding}::numeric - coalesce(${tradeExecutions.accumulatedFunding}, 0))`;
  const margin = sql`nullif(${tradeExecutions.entryPrice} * ${tradeExecutions.quantity} / coalesce(${tradeExecutions.leverage}, 1), 0)`;
  const isClosed = sql`${tradeExecutions.status} = 'closed'`;

  await db
    .update(tradeExecutions)
    .set({
      accumulatedFunding: funding,
      pnl: sql`case when ${isClosed} then ${tradeExecutions.pnl} + ${fundingNotInTheResult} else ${tradeExecutions.pnl} end`,
      pnlPercent: sql`case when ${isClosed} then ${tradeExecutions.pnlPercent} + coalesce(${fundingNotInTheResult} / ${margin} * 100, 0) else ${tradeExecutions.pnlPercent} end`,
      updatedAt: new Date(),
    })
    .where(eq(tradeExecutions.id, executionId));
};

interface MomentOfTrade {
  walletId: string;
  symbol: string;
  time: Date;
}

const findTradeHeldBetween = async ({ walletId, symbol, time }: MomentOfTrade, toleranceMs: number): Promise<string | null> => {
  const latestOpening = new Date(time.getTime() + toleranceMs);
  const earliestClose = new Date(time.getTime() - toleranceMs);
  const [match] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        inArray(tradeExecutions.status, STATUSES_OF_HELD_TRADES),
        lte(tradeExecutions.openedAt, latestOpening),
        or(isNull(tradeExecutions.closedAt), gte(tradeExecutions.closedAt, earliestClose)),
      ),
    )
    .orderBy(asc(tradeExecutions.openedAt))
    .limit(1);

  return match?.id ?? null;
};

const findTradeHeldAt = async (moment: MomentOfTrade): Promise<string | null> =>
  (await findTradeHeldBetween(moment, 0)) ?? findTradeHeldBetween(moment, CLOCK_DIFFERENCE_MS);

export const linkIncomeToExecution = async (input: LinkIncomeToExecutionInput): Promise<string | null> => {
  const executionId = await findTradeHeldAt({ walletId: input.walletId, symbol: input.symbol, time: input.incomeTime });
  if (!executionId) return null;

  await db
    .update(incomeEvents)
    .set({ executionId })
    .where(
      and(
        eq(incomeEvents.walletId, input.walletId),
        eq(incomeEvents.binanceTranId, input.binanceTranId),
        isNull(incomeEvents.executionId),
      ),
    );

  if (input.incomeType === 'FUNDING_FEE') await recomputeExecutionAccumulatedFunding(executionId);

  return executionId;
};

export const linkEventsToTheTradesThatHeldThem = async (walletId: string): Promise<number> => {
  const misplaced = await db
    .select({ id: incomeEvents.id, symbol: incomeEvents.symbol, incomeType: incomeEvents.incomeType, incomeTime: incomeEvents.incomeTime })
    .from(incomeEvents)
    .leftJoin(tradeExecutions, eq(tradeExecutions.id, incomeEvents.executionId))
    .where(and(
      eq(incomeEvents.walletId, walletId),
      isNotNull(incomeEvents.symbol),
      inArray(incomeEvents.incomeType, [...PNL_CONTRIBUTING_TYPES]),
      or(
        eq(tradeExecutions.status, 'cancelled'),
        and(isNull(tradeExecutions.id), gte(incomeEvents.incomeTime, new Date(Date.now() - RELINK_WINDOW_MS))),
      ),
    ));

  const tradesWithMovedFunding = new Set<string>();
  let moved = 0;
  for (const { id, symbol, incomeType, incomeTime } of misplaced) {
    const executionId = symbol && await findTradeHeldAt({ walletId, symbol, time: incomeTime });
    if (!executionId) continue;
    await db.update(incomeEvents).set({ executionId }).where(eq(incomeEvents.id, id));
    if (incomeType === 'FUNDING_FEE') tradesWithMovedFunding.add(executionId);
    moved++;
  }

  for (const executionId of tradesWithMovedFunding) await recomputeExecutionAccumulatedFunding(executionId);
  return moved;
};
