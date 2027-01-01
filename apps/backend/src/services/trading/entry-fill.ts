import { sleep } from '@marketmind/utils';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { getFuturesClient, type OrderEntryFeeResult } from '../../exchange';
import { logger } from '../../logging/logger';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';

const ENTRY_FILL_LOOKUP = {
  MAX_ATTEMPTS: 2,
  RETRY_DELAY_MS: 250,
} as const;

type EntryPriceSource = 'EXCHANGE' | 'PLACEHOLDER';

export interface ExchangeEntryFillRequest {
  wallet: Wallet;
  symbol: string;
  orderId: string;
  executionId: string;
  entryPriceSource: EntryPriceSource;
}

const readExchangeEntryFill = async ({ wallet, symbol, orderId }: ExchangeEntryFillRequest): Promise<OrderEntryFeeResult | null> => {
  const client = getFuturesClient(wallet);
  for (let attempt = 1; attempt <= ENTRY_FILL_LOOKUP.MAX_ATTEMPTS; attempt += 1) {
    const fill = await client.getOrderEntryFee(symbol, orderId);
    if (fill) return fill;
    if (attempt < ENTRY_FILL_LOOKUP.MAX_ATTEMPTS) await sleep(ENTRY_FILL_LOOKUP.RETRY_DELAY_MS);
  }
  return null;
};

export const storeExchangeEntryFill = async (request: ExchangeEntryFillRequest): Promise<void> => {
  const { symbol, orderId, executionId, entryPriceSource } = request;
  const fill = await readExchangeEntryFill(request);
  if (!fill) {
    logger.warn({ symbol, orderId, executionId }, '[EntryFill] Fills of the entry order could not be read, entry fee left unset');
    return;
  }

  const [stored] = await db
    .update(tradeExecutions)
    .set({
      entryFee: fill.entryFee.toString(),
      ...(fill.commissionAsset ? { commissionAsset: fill.commissionAsset } : {}),
      ...(entryPriceSource === 'PLACEHOLDER' && fill.avgPrice > 0 ? { entryPrice: fill.avgPrice.toString() } : {}),
      updatedAt: new Date(),
    })
    .where(eq(tradeExecutions.id, executionId))
    .returning();
  if (stored) broadcastStoredExecution(stored);
};
