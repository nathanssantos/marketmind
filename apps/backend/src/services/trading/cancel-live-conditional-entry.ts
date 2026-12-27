import type { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { mapBinanceErrorToTRPC } from '../../utils/binanceErrorHandler';
import { internalServerError, refused } from '../../utils/trpc-errors';
import { createBinanceFuturesClient } from '../binance-futures-client';
import { serializeError } from '../logger';
import { cancelPendingEntryOrder } from '../user-stream/pending-entry-order-cancel';

const ENTRY_ALREADY_TRIGGERED = 'This entry already triggered and can no longer be cancelled.';

export const entryAlreadyTriggered = (): TRPCError => refused('ENTRY_ALREADY_TRIGGERED', ENTRY_ALREADY_TRIGGERED);

export const errorOfTheExchange = (error: unknown): TRPCError =>
  error instanceof Error ? mapBinanceErrorToTRPC(error) : internalServerError(serializeError(error), error);

export interface LiveConditionalEntry {
  wallet: Wallet;
  symbol: string;
  orderId: string;
}

export const isEntryOrder = async ({ wallet, orderId }: Pick<LiveConditionalEntry, 'wallet' | 'orderId'>): Promise<boolean> => {
  const [entry] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.entryOrderId, orderId)))
    .limit(1);
  return !!entry;
};

export const cancelLiveConditionalEntry = async ({ wallet, symbol, orderId }: LiveConditionalEntry): Promise<void> => {
  const cancel = await cancelPendingEntryOrder({
    apiClient: createBinanceFuturesClient(wallet),
    walletId: wallet.id,
    symbol,
    orderId,
    isConditional: true,
  });
  if (cancel.outcome === 'ALREADY_TRIGGERED') throw entryAlreadyTriggered();
  if (cancel.outcome === 'NOT_CANCELLED') throw errorOfTheExchange(cancel.error);
};
