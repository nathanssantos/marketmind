import type { MarketType } from '@marketmind/types';
import { db } from '../../db';
import type { Wallet } from '../../db/schema';
import { orders } from '../../db/schema';

export interface FilledExitOrder {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  status: string;
  price?: string;
  avgPrice?: string;
  origQty?: string;
  executedQty?: string;
  timeInForce?: string;
  reduceOnly?: boolean;
  time?: number;
  updateTime?: number;
}

interface RecordExitOrderOptions {
  wallet: Pick<Wallet, 'id' | 'userId'>;
  marketType: MarketType;
  order: FilledExitOrder;
}

const fillPriceOf = (order: FilledExitOrder): string | undefined => {
  const averagePrice = parseFloat(order.avgPrice ?? '0');
  return averagePrice > 0 ? order.avgPrice : order.price;
};

export const recordExitOrder = async ({ wallet, marketType, order }: RecordExitOrderOptions): Promise<void> => {
  const recordedAt = Date.now();

  await db
    .insert(orders)
    .values({
      orderId: order.orderId,
      userId: wallet.userId,
      walletId: wallet.id,
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      price: fillPriceOf(order),
      origQty: order.origQty,
      executedQty: order.executedQty,
      status: order.status,
      timeInForce: order.timeInForce,
      time: order.time ?? recordedAt,
      updateTime: order.updateTime ?? recordedAt,
      marketType,
      reduceOnly: order.reduceOnly ?? false,
    })
    .onConflictDoNothing({ target: orders.orderId });
};
