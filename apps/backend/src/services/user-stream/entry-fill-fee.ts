import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { getOrderEntryFee } from '../binance-futures-client';
import { logger } from '../logger';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';

export const DEFAULT_COMMISSION_ASSET = 'USDT';

export interface FilledOrderFee {
  amount: number;
  asset: string;
  coversTheWholeOrder: boolean;
}

export interface FilledOrderFeeLookup {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  orderId: number;
  eventCommission: string;
  eventCommissionAsset: string;
}

export interface FilledOrderFeeAddition {
  walletId: string;
  executionId: string;
  fee: FilledOrderFee;
}

export const readFilledOrderFee = async (lookup: FilledOrderFeeLookup): Promise<FilledOrderFee> => {
  const { ctx, walletId, symbol, orderId, eventCommission, eventCommissionAsset } = lookup;
  const asset = eventCommissionAsset || DEFAULT_COMMISSION_ASSET;
  const eventFee = parseFloat(eventCommission || '0');

  const connection = ctx.connections.get(walletId);
  if (!connection) return { amount: eventFee, asset, coversTheWholeOrder: false };

  const exchangeFill = await getOrderEntryFee(connection.apiClient, symbol, String(orderId)).catch(() => null);
  if (!exchangeFill || !(exchangeFill.entryFee > 0)) return { amount: eventFee, asset, coversTheWholeOrder: false };

  return { amount: exchangeFill.entryFee, asset, coversTheWholeOrder: true };
};

export const feeNotCountedYet = (fee: FilledOrderFee, counted: number): FilledOrderFee =>
  fee.coversTheWholeOrder ? { ...fee, amount: Math.max(0, fee.amount - counted) } : fee;

export const addFilledOrderFeeToEntryFee = async ({ walletId, executionId, fee }: FilledOrderFeeAddition): Promise<void> => {
  if (!(fee.amount > 0)) return;

  const [updatedExecution] = await db
    .update(tradeExecutions)
    .set({
      entryFee: sql`coalesce(${tradeExecutions.entryFee}, 0) + ${fee.amount.toString()}`,
      commissionAsset: fee.asset,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tradeExecutions.id, executionId),
        or(
          isNull(tradeExecutions.entryFee),
          eq(sql`coalesce(${tradeExecutions.commissionAsset}, ${DEFAULT_COMMISSION_ASSET})`, fee.asset)
        )
      )
    )
    .returning({
      id: tradeExecutions.id,
      entryFee: tradeExecutions.entryFee,
      commissionAsset: tradeExecutions.commissionAsset,
    });

  if (!updatedExecution) {
    logger.warn(
      { executionId, feeAmount: fee.amount, feeAsset: fee.asset },
      '[FuturesUserStream] Fee of an add left out of the entry fee: the stored fee is in another asset'
    );
    return;
  }

  getWebSocketService()?.emitPositionUpdate(walletId, updatedExecution);
};
