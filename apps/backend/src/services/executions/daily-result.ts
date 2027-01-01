import { EXIT_REASON, type MarketType } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { and, eq, gte, inArray, lt, or, sum } from 'drizzle-orm';
import { db } from '../../db';
import { incomeEvents, tradeExecutions, type TradeExecution } from '../../db/schema';
import { startOfDayInTz } from '../../utils/tz-bucket';
import { positionMonitorService } from '../position-monitor';

const listTradesClosedSince = async (walletId: string, since: Date): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        gte(tradeExecutions.closedAt, since),
        or(eq(tradeExecutions.status, 'closed'), eq(tradeExecutions.exitReason, EXIT_REASON.SL_CREATION_FAILED))
      )
    );

const readResultsBefore = async (walletId: string, trades: TradeExecution[], before: Date): Promise<Map<string | null, number>> => {
  if (trades.length === 0) return new Map();
  const rows = await db
    .select({ executionId: incomeEvents.executionId, total: sum(incomeEvents.amount) })
    .from(incomeEvents)
    .where(
      and(
        eq(incomeEvents.walletId, walletId),
        eq(incomeEvents.incomeType, 'REALIZED_PNL'),
        lt(incomeEvents.incomeTime, before),
        inArray(incomeEvents.executionId, trades.map(({ id }) => id))
      )
    )
    .groupBy(incomeEvents.executionId);
  return new Map(rows.map(({ executionId, total }) => [executionId, Number(total ?? 0)]));
};

const partialResultOf = (trade: TradeExecution): number => Number(trade.partialClosePnl ?? 0);

const lastCloseResultOf = (trade: TradeExecution): number =>
  trade.pnl === null ? 0 : Number(trade.pnl) - partialResultOf(trade);

const readUnrealizedLoss = async (trade: TradeExecution): Promise<number> => {
  const marketType: MarketType = trade.marketType ?? 'FUTURES';
  const { grossPnl } = calculatePnl({
    entryPrice: Number(trade.entryPrice),
    exitPrice: await positionMonitorService.getCurrentPrice(trade.symbol, marketType),
    quantity: Number(trade.quantity),
    side: trade.side,
    marketType,
  });
  if (!Number.isFinite(grossPnl)) throw new Error(`No current price for ${trade.symbol}`);
  return Math.min(0, grossPnl);
};

interface DailyResultQuery {
  walletId: string;
  openPositions: TradeExecution[];
}

export const readDailyResult = async ({ walletId, openPositions }: DailyResultQuery): Promise<number> => {
  const dayStart = startOfDayInTz(new Date(), 'UTC');
  const closedToday = await listTradesClosedSince(walletId, dayStart);

  const tradesWithPartials = [...closedToday, ...openPositions].filter((trade) => partialResultOf(trade) !== 0);
  const carriedPartials = tradesWithPartials.filter(({ openedAt }) => openedAt < dayStart);
  const resultsBeforeToday = await readResultsBefore(walletId, carriedPartials, dayStart);
  const partialResultToday = (trade: TradeExecution): number =>
    trade.openedAt >= dayStart
      ? partialResultOf(trade)
      : Math.min(0, partialResultOf(trade) - (resultsBeforeToday.get(trade.id) ?? 0));

  const unrealizedLosses = await Promise.all(openPositions.filter(({ setupType }) => setupType).map(readUnrealizedLoss));

  return [...closedToday.map(lastCloseResultOf), ...tradesWithPartials.map(partialResultToday), ...unrealizedLosses]
    .reduce((total, result) => total + result, 0);
};
