import type { PositionSide } from '@marketmind/types';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type NewTradeExecution, type TradeExecution } from '../../db/schema';

export const storeUnlessTheSideIsOpen = (
  entry: NewTradeExecution & { side: PositionSide },
): Promise<{ stored: TradeExecution | null; alreadyOpen: string | null }> =>
  db.transaction(async (transaction) => {
    const { walletId, symbol, side } = entry;
    const lockName = `adoption:${walletId}:${symbol}`;
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${lockName}))`);
    const [open] = await transaction
      .select({ id: tradeExecutions.id })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.side, side),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES'),
        ),
      )
      .limit(1);
    if (open) return { stored: null, alreadyOpen: open.id };
    const [stored] = await transaction.insert(tradeExecutions).values(entry).returning();
    return { stored: stored ?? null, alreadyOpen: null };
  });
