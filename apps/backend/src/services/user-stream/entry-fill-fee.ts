import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { getOrderEntryFee } from '../binance-futures-client';
import { answerWithin, PRICE_READ_TIMEOUT_MS, quoteAssetOfFuturesSymbol, sumCommissionsInQuoteAsset } from '../commission-in-quote-asset';
import { logger } from '../logger';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';

const ORDER_FEE_READ_TIMEOUT_MS = 2 * PRICE_READ_TIMEOUT_MS;

export interface CountedFee {
  amount: number;
  asset: string;
}

export interface FilledOrderFee extends CountedFee {
  coversTheWholeOrder: boolean;
}

export interface EventFeeLookup {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  eventCommission: string;
  eventCommissionAsset: string;
  filledAt: number;
}

export interface FilledOrderFeeLookup extends EventFeeLookup {
  orderId: number;
}

interface FeeToBook {
  fee: FilledOrderFee;
  feeAssetPerStoredUnit: number | null;
}

interface FeeBooking extends FeeToBook {
  walletId: string;
  executionId: string;
  counted: CountedFee;
}

type StoredFee = Pick<TradeExecution, 'symbol' | 'entryFee' | 'commissionAsset'>;

export const storedFeeOf = ({ symbol, entryFee, commissionAsset }: StoredFee): CountedFee => ({
  amount: parseFloat(entryFee ?? '0'),
  asset: commissionAsset ?? quoteAssetOfFuturesSymbol(symbol),
});

export const nothingCounted = (symbol: string): CountedFee => ({ amount: 0, asset: quoteAssetOfFuturesSymbol(symbol) });

export const readEventFee = async (lookup: EventFeeLookup): Promise<CountedFee> => {
  const { ctx, walletId, symbol, eventCommission, eventCommissionAsset, filledAt } = lookup;
  const asPaid = { amount: parseFloat(eventCommission || '0'), asset: eventCommissionAsset || quoteAssetOfFuturesSymbol(symbol) };
  const client = ctx.connections.get(walletId)?.apiClient;
  if (!client) return asPaid;

  const { amount, asset, unconverted } = await sumCommissionsInQuoteAsset({ client, symbol, commissions: [{ ...asPaid, time: filledAt }] });
  return unconverted ? asPaid : { amount, asset };
};

export const readFilledOrderFee = async (lookup: FilledOrderFeeLookup): Promise<FilledOrderFee> => {
  const { ctx, walletId, symbol, orderId, eventCommissionAsset } = lookup;
  const client = ctx.connections.get(walletId)?.apiClient;
  const exchangeFill = client ? await answerWithin(ORDER_FEE_READ_TIMEOUT_MS, getOrderEntryFee(client, symbol, String(orderId))).catch(() => null) : null;
  if (!exchangeFill || !(exchangeFill.entryFee > 0)) return { ...(await readEventFee(lookup)), coversTheWholeOrder: false };

  const asset = exchangeFill.commissionAsset ?? (eventCommissionAsset || quoteAssetOfFuturesSymbol(symbol));
  return { amount: exchangeFill.entryFee, asset, coversTheWholeOrder: true };
};

const readFeeAssetPerStoredUnit = async (
  { ctx, walletId, symbol }: FilledOrderFeeLookup,
  { fee, executionId, counted }: { fee: FilledOrderFee; executionId: string; counted: CountedFee }
): Promise<number | null> => {
  const client = ctx.connections.get(walletId)?.apiClient;
  if (!client || fee.asset !== quoteAssetOfFuturesSymbol(symbol)) return null;

  const [execution] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!execution) return null;
  const inAnotherAsset = [storedFeeOf(execution), counted].find(({ amount, asset }) => amount > 0 && asset !== fee.asset);
  if (!inAnotherAsset) return null;

  const { amount, unconverted } = await sumCommissionsInQuoteAsset({
    client,
    symbol,
    commissions: [{ amount: 1, asset: inAnotherAsset.asset, time: execution.openedAt.getTime() }],
  });
  return unconverted ? null : amount;
};

export const readFeeToBook = async (lookup: FilledOrderFeeLookup, executionId: string, counted: CountedFee): Promise<FeeToBook> => {
  const fee = await readFilledOrderFee(lookup);
  return { fee, feeAssetPerStoredUnit: await readFeeAssetPerStoredUnit(lookup, { fee, executionId, counted }) };
};

export const bookFilledOrderFee = async ({ walletId, executionId, fee, feeAssetPerStoredUnit, counted }: FeeBooking): Promise<CountedFee> => {
  const inFeeAsset = ({ amount, asset }: CountedFee): number | null => {
    if (amount === 0 || asset === fee.asset) return amount;
    return feeAssetPerStoredUnit === null ? null : amount * feeAssetPerStoredUnit;
  };

  const mayAlreadyBeCounted = !fee.coversTheWholeOrder && counted.amount > 0;
  if (mayAlreadyBeCounted) {
    logger.warn(
      { executionId, feeAmount: fee.amount, feeAsset: fee.asset },
      '[FuturesUserStream] Fee of a part left out of the entry fee: the trades of the order could not be read, and part of its fee is already counted'
    );
    return counted;
  }

  const { updatedExecution, countedNow } = await db.transaction(async (tx) => {
    const [execution] = await tx
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
      .for('update');
    if (!execution) return { updatedExecution: null, countedNow: counted };

    const stored = inFeeAsset(storedFeeOf(execution));
    const alreadyCounted = inFeeAsset(counted);
    if (stored === null || alreadyCounted === null) {
      logger.warn(
        { executionId, feeAmount: fee.amount, feeAsset: fee.asset },
        '[FuturesUserStream] Fee of an add left out of the entry fee: the stored fee is in another asset'
      );
      return { updatedExecution: null, countedNow: counted };
    }

    const addition = fee.coversTheWholeOrder ? Math.max(0, fee.amount - alreadyCounted) : fee.amount;
    if (!(addition > 0)) return { updatedExecution: null, countedNow: counted };

    const [updated] = await tx
      .update(tradeExecutions)
      .set({ entryFee: (stored + addition).toString(), commissionAsset: fee.asset, updatedAt: new Date() })
      .where(eq(tradeExecutions.id, executionId))
      .returning({
        id: tradeExecutions.id,
        entryFee: tradeExecutions.entryFee,
        commissionAsset: tradeExecutions.commissionAsset,
      });
    return { updatedExecution: updated ?? null, countedNow: { amount: alreadyCounted + addition, asset: fee.asset } };
  });

  if (updatedExecution) getWebSocketService()?.emitPositionUpdate(walletId, updatedExecution);
  return countedNow;
};

export const addFeeOfFilledOrder = async (lookup: FilledOrderFeeLookup, executionId: string, counted: CountedFee): Promise<void> => {
  const { ctx, walletId, symbol } = lookup;
  const feeToBook = await readFeeToBook(lookup, executionId, counted);
  await ctx.withPyramidLock(walletId, symbol, () => bookFilledOrderFee({ walletId, executionId, counted, ...feeToBook }));
};
