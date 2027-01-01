import type { PositionSide } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { generateEntityId } from '../../utils/id';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { executionWhileOpen } from '../executions/futures-executions';
import { storeUnlessTheSideIsOpen } from '../executions/store-unless-side-is-open';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { quoteAssetOfFuturesSymbol } from '../wallets/commission-in-quote-asset';
import { completeOpenedEntry } from './complete-opened-entry';
import { takeEntryOfReducingOrder } from './exit-order-memory';
import type { UserStreamContext } from './types';

export interface FlippedPosition {
  ctx: UserStreamContext;
  closedEntry: TradeExecution;
  side: PositionSide;
  quantity: number;
  entryPrice: number;
  orderId: string;
  orderType: string;
  triggeredAlgoId: string | undefined;
}

interface OrderThatFlipped {
  walletId: string;
  orderIds: string[];
  orderType: string;
}

type EntryOfTheOrder = Pick<TradeExecution, 'entryOrderId' | 'entryOrderType' | 'stopLoss' | 'takeProfit'>;

const readEntryOfTheOrder = async ({ walletId, orderIds, orderType }: OrderThatFlipped): Promise<EntryOfTheOrder> => {
  const [order] = await db
    .select({ orderId: orders.orderId, stopLoss: orders.stopLossIntent, takeProfit: orders.takeProfitIntent })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.marketType, 'FUTURES'), inArray(orders.orderId, orderIds)))
    .limit(1);
  return {
    entryOrderId: order?.orderId ?? null,
    entryOrderType: orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
    stopLoss: order?.stopLoss ?? null,
    takeProfit: order?.takeProfit ?? null,
  };
};

const openNewSide = async (flip: FlippedPosition): Promise<string | null> => {
  const { ctx, closedEntry, side, quantity, entryPrice, orderId, orderType, triggeredAlgoId } = flip;
  const { walletId, userId, symbol, leverage } = closedEntry;
  const orderIds = triggeredAlgoId ? [orderId, triggeredAlgoId] : [orderId];
  const waitingEntry = takeEntryOfReducingOrder(walletId, orderIds);
  const entry = waitingEntry ?? { userId, walletId, symbol, leverage, marketType: 'FUTURES', ...(await readEntryOfTheOrder({ walletId, orderIds, orderType })) };
  const now = new Date();
  const { stored: opened, alreadyOpen } = await storeUnlessTheSideIsOpen({
    ...entry,
    id: generateEntityId(),
    side,
    status: 'open',
    entryPrice: entryPrice.toString(),
    quantity: quantity.toString(),
    entryFee: null,
    commissionAsset: null,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  if (!opened) {
    logger.info({ walletId, symbol, side, orderId, alreadyOpen }, '[FuturesUserStream] New side of a flip was already stored - left as it is');
    return null;
  }

  logger.info(
    { walletId, symbol, side, orderId, executionId: opened.id, quantity, entryPrice, closedExecutionId: closedEntry.id },
    '[FuturesUserStream] Order larger than the position - the new side was opened',
  );
  binancePriceStreamService.invalidateExecutionCache(symbol);
  await completeOpenedEntry({ ctx, walletId, symbol, orderId: opened.entryOrderId ?? orderId, execution: opened, source: waitingEntry ? 'LIMIT_FILL' : 'MANUAL_FILL' });
  return opened.id;
};

export const openFlippedPosition = async (flip: FlippedPosition): Promise<string | null> => {
  try {
    return await openNewSide(flip);
  } catch (error) {
    const { closedEntry: { walletId, symbol }, side, orderId } = flip;
    logger.error({ walletId, symbol, side, orderId, error: serializeError(error) }, '[FuturesUserStream] New side of a flip was not stored - left to the position sync');
    return null;
  }
};

export const bookEntryFeeOfTheFlip = async (executionId: string, symbol: string, entryFee: number): Promise<void> => {
  const [booked] = await db
    .update(tradeExecutions)
    .set({ entryFee: entryFee.toString(), commissionAsset: quoteAssetOfFuturesSymbol(symbol), updatedAt: new Date() })
    .where(executionWhileOpen(executionId))
    .returning();
  if (booked) broadcastStoredExecution(booked);
};
