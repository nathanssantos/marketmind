import { and, eq, type SQL } from 'drizzle-orm';
import { tradeExecutions } from '../../db/schema';
import type { TradeExecutionStatus } from '../database/tradeExecutionQueries';

export interface FuturesExecutionsQuery {
  walletId: string;
  symbol: string;
  status: TradeExecutionStatus;
}

export const futuresExecutionsOfSymbol = ({ walletId, symbol, status }: FuturesExecutionsQuery): SQL | undefined =>
  and(
    eq(tradeExecutions.walletId, walletId),
    eq(tradeExecutions.symbol, symbol),
    eq(tradeExecutions.status, status),
    eq(tradeExecutions.marketType, 'FUTURES'),
  );

export const executionWhileOpen = (executionId: string): SQL | undefined =>
  and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open'));
