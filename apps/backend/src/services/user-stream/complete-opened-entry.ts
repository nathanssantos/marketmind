import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { getPosition } from '../binance-futures-client';
import { logHandlerAction } from '../binance-event-logger';
import { getWebSocketService } from '../websocket';
import { emitPositionOpenedToast } from './emit-position-toast';
import { addFilledOrderFeeToEntryFee, feeNotCountedYet, readFilledOrderFee } from './entry-fill-fee';
import { placeProtectionOfOpenedEntry } from './opened-entry-protection';
import type { UserStreamContext } from './types';

export interface EntryFillFeeReport {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  orderId: string;
  commission: string;
  commissionAsset: string;
}

export interface OpenedEntry extends EntryFillFeeReport {
  execution: TradeExecution;
  feeCountedBefore: string | null;
}

export const countEntryFillFee = async (
  report: EntryFillFeeReport,
  executionId: string,
  feeCountedBefore: string | null
): Promise<number> => {
  const counted = parseFloat(feeCountedBefore ?? '0');
  const fee = feeNotCountedYet(
    await readFilledOrderFee({
      ctx: report.ctx,
      walletId: report.walletId,
      symbol: report.symbol,
      orderId: Number(report.orderId),
      eventCommission: report.commission,
      eventCommissionAsset: report.commissionAsset,
    }),
    counted
  );
  await addFilledOrderFeeToEntryFee({ walletId: report.walletId, executionId, fee });
  return counted + fee.amount;
};

const readExchangeLevels = async (
  ctx: UserStreamContext,
  walletId: string,
  symbol: string
): Promise<Pick<Partial<TradeExecution>, 'liquidationPrice' | 'breakevenPrice'>> => {
  const connection = ctx.connections.get(walletId);
  if (!connection) return {};

  const position = await getPosition(connection.apiClient, symbol).catch(() => null);
  const liquidationPrice = parseFloat(position?.liquidationPrice ?? '');
  const breakevenPrice = parseFloat(position?.breakEvenPrice ?? '0');
  return {
    ...(Number.isFinite(liquidationPrice) ? { liquidationPrice: liquidationPrice.toString() } : {}),
    ...(breakevenPrice > 0 ? { breakevenPrice: breakevenPrice.toString() } : {}),
  };
};

export const completeOpenedEntry = async (entry: OpenedEntry): Promise<number> => {
  const { ctx, walletId, symbol, orderId, execution, feeCountedBefore } = entry;
  const entryPrice = parseFloat(execution.entryPrice);
  const quantity = parseFloat(execution.quantity);

  const wsService = getWebSocketService();
  wsService?.emitPositionUpdate(walletId, execution);
  if (wsService) {
    emitPositionOpenedToast(wsService, walletId, {
      executionId: execution.id,
      symbol,
      side: execution.side,
      entryPrice,
      quantity,
      source: 'LIMIT_FILL',
    });
  }
  logHandlerAction({
    handler: 'pending-fill',
    walletId,
    executionId: execution.id,
    orderId,
    action: 'position-activated',
    extra: { symbol, side: execution.side, fillPrice: entryPrice, fillQty: quantity },
  });

  await placeProtectionOfOpenedEntry({ ctx, walletId, executionId: execution.id, entryOrderId: orderId, entryQuantity: quantity });

  const feeCounted = await countEntryFillFee(entry, execution.id, feeCountedBefore);
  const [completed] = await db
    .update(tradeExecutions)
    .set({ ...(await readExchangeLevels(ctx, walletId, symbol)), updatedAt: new Date() })
    .where(eq(tradeExecutions.id, execution.id))
    .returning();
  if (completed) wsService?.emitPositionUpdate(walletId, completed);

  return feeCounted;
};
