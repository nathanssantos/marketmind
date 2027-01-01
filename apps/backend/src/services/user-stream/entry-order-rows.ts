import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';

const QUANTITY_DECIMALS = 8;

export const withoutFloatNoise = (quantity: number): number => Number(quantity.toFixed(QUANTITY_DECIMALS));

export interface EntryOrderProgress {
  orderQuantity: number;
  executedQuantity: number;
  restingQuantity: number;
}

export const quantityNotOpenedYet = ({ orderQuantity, executedQuantity, restingQuantity }: EntryOrderProgress): number => {
  const alreadyOpened = Math.max(0, orderQuantity - restingQuantity);
  return Math.max(0, withoutFloatNoise(executedQuantity - alreadyOpened));
};

export const readPendingEntry = async (executionId: string): Promise<TradeExecution | undefined> => {
  const [pendingEntry] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'pending')))
    .limit(1);
  return pendingEntry;
};

export const readOpenFuturesExecution = async (walletId: string, symbol: string): Promise<TradeExecution | undefined> => {
  const [openExecution] = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES')
      )
    )
    .limit(1);
  return openExecution;
};
