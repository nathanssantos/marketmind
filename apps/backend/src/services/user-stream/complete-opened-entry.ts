import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { getPosition } from '../binance/binance-futures-client';
import { logHandlerAction } from '../binance/binance-event-logger';
import { getWebSocketService } from '../websocket';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { emitPositionOpenedToast, type PositionOpenedToastInput } from './emit-position-toast';
import type { FilledOrderFeeLookup } from './entry-fill-fee';
import { placeProtectionOfOpenedEntry } from './opened-entry-protection';
import type { UserStreamContext } from './types';

export interface EntryFillFeeReport {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  orderId: string;
  commission: string;
  commissionAsset: string;
  filledAt: number;
}

export interface OpenedEntry extends Pick<EntryFillFeeReport, 'ctx' | 'walletId' | 'symbol' | 'orderId'> {
  execution: TradeExecution;
  source?: NonNullable<PositionOpenedToastInput['source']>;
}

export const feeLookupOf = ({ ctx, walletId, symbol, orderId, commission, commissionAsset, filledAt }: EntryFillFeeReport): FilledOrderFeeLookup => ({
  ctx,
  walletId,
  symbol,
  orderId: Number(orderId),
  eventCommission: commission,
  eventCommissionAsset: commissionAsset,
  filledAt,
});

const readExchangeLevels = async (
  ctx: UserStreamContext,
  walletId: string,
  symbol: string
): Promise<Pick<Partial<TradeExecution>, 'liquidationPrice' | 'breakevenPrice'>> => {
  const connection = ctx.connections.get(walletId);
  if (!connection) return {};

  const position = await withinReadLimit(getPosition(connection.apiClient, symbol)).catch(() => null);
  const liquidationPrice = parseFloat(position?.liquidationPrice ?? '');
  const breakevenPrice = parseFloat(position?.breakEvenPrice ?? '0');
  return {
    ...(Number.isFinite(liquidationPrice) ? { liquidationPrice: liquidationPrice.toString() } : {}),
    ...(breakevenPrice > 0 ? { breakevenPrice: breakevenPrice.toString() } : {}),
  };
};

export const completeOpenedEntry = async (entry: OpenedEntry): Promise<void> => {
  const { ctx, walletId, symbol, orderId, execution, source = 'LIMIT_FILL' } = entry;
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
      source,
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

  const [completed] = await db
    .update(tradeExecutions)
    .set({ ...(await readExchangeLevels(ctx, walletId, symbol)), updatedAt: new Date() })
    .where(eq(tradeExecutions.id, execution.id))
    .returning();
  if (completed) wsService?.emitPositionUpdate(walletId, completed);
};
