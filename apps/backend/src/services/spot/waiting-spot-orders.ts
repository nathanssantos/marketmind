import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { badRequest, conflict } from '../../utils/trpc-errors';
import { broadcastStoredExecution } from '../stored-execution-broadcast';
import { withWriteLock } from '../write-op-mutex';
import { findOpenSpotTrade } from './apply-spot-fills';
import { placeWaitingSpotOrder, storeWaitingSpotEntry } from './place-spot-order';
import { readSpotSymbolRules, type SpotSymbolRules } from './spot-order-request';
import { followWithProtection } from './spot-order-turn';
import { cancelAndSettle, readSpotPrice } from './spot-protection';
import { listWorkingSpotOrders, quantityLeftOf, readSpotOrderRows, type SpotMarket } from './spot-trade-row';

export interface SpotEntryMove {
  wallet: Wallet;
  executionId: string;
  symbol: string;
  newPrice: number;
}

export interface MovedSpotEntry {
  oldOrderId: string;
  newOrderId: string;
  quantity: string;
  newPrice: string;
}

export const ENTRY_NO_LONGER_WAITING = 'This order is no longer waiting. It was filled or cancelled.';

const readWaitingEntry = async ({ wallet, executionId }: SpotEntryMove): Promise<TradeExecution & { entryOrderId: string }> => {
  const [waiting] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'pending')))
    .limit(1);
  if (!waiting?.entryOrderId) throw conflict(ENTRY_NO_LONGER_WAITING);
  return { ...waiting, entryOrderId: waiting.entryOrderId };
};

const refuseTriggerAlreadyPassed = async ({ wallet, symbol, newPrice }: SpotEntryMove, { type }: Order): Promise<void> => {
  const isStop = type.startsWith('STOP_LOSS');
  if (!isStop && !type.startsWith('TAKE_PROFIT')) return;
  const marketPrice = await readSpotPrice(wallet, symbol);
  if (isStop && newPrice <= marketPrice) throw badRequest(`This order buys when the price rises to it. Place it above the current price (${marketPrice}).`);
  if (!isStop && newPrice >= marketPrice) throw badRequest(`This order buys when the price falls to it. Place it below the current price (${marketPrice}).`);
};

const keepWaitingAs = async ({ id }: TradeExecution, order: Order): Promise<void> => {
  const [waiting] = await db
    .update(tradeExecutions)
    .set({ status: 'pending', closedAt: null, entryOrderId: order.orderId, entryPrice: order.price ?? '0', limitEntryPrice: order.price, quantity: order.origQty ?? '0', updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.status, 'cancelled')))
    .returning();
  if (waiting) broadcastStoredExecution(waiting);
  else await storeWaitingSpotEntry(order);
};

const moveInTurn = async (move: SpotEntryMove, rules: SpotSymbolRules): Promise<MovedSpotEntry> => {
  const { wallet, symbol } = move;
  const waiting = await readWaitingEntry(move);
  const oldOrderId = waiting.entryOrderId;
  const [resting] = await readSpotOrderRows(wallet, [oldOrderId]);
  const oldPrice = resting?.price;
  if (!resting || !oldPrice) throw conflict(ENTRY_NO_LONGER_WAITING);
  await refuseTriggerAlreadyPassed(move, resting);

  await cancelAndSettle({ wallet, symbol }, oldOrderId);
  const [ended] = await readSpotOrderRows(wallet, [oldOrderId]);
  const quantity = ended ? quantityLeftOf(ended) : 0;
  if (quantity <= 0) throw conflict(ENTRY_NO_LONGER_WAITING);

  const placeAt = (price: string): Promise<Order> => placeWaitingSpotOrder({ wallet, resting, price, quantity, stopLoss: waiting.stopLoss, takeProfit: waiting.takeProfit }, rules);
  const newPrice = rules.priceAsSent(move.newPrice);
  try {
    const placed = await placeAt(newPrice);
    await keepWaitingAs(waiting, placed);
    return { oldOrderId, newOrderId: placed.orderId, quantity: placed.origQty ?? '0', newPrice };
  } catch (error) {
    await placeAt(oldPrice).then((restored) => keepWaitingAs(waiting, restored), () => undefined);
    throw error;
  }
};

export const moveWaitingSpotEntry = async (move: SpotEntryMove): Promise<MovedSpotEntry> => {
  const { wallet, symbol } = move;
  const rules = await readSpotSymbolRules(symbol);
  return withWriteLock(wallet.id, symbol, async () => {
    try {
      return await moveInTurn(move, rules);
    } finally {
      await followWithProtection({ wallet, symbol });
    }
  });
};

export const cancelWaitingSpotOrders = ({ wallet, symbol }: SpotMarket): Promise<string[]> =>
  withWriteLock(wallet.id, symbol, async () => {
    const trade = await findOpenSpotTrade(db, { walletId: wallet.id, symbol });
    const protection = [trade?.stopLossOrderId, trade?.takeProfitOrderId];
    const cancelled: string[] = [];
    try {
      for (const { orderId } of await listWorkingSpotOrders({ wallet, symbol })) {
        if (protection.includes(orderId)) continue;
        await cancelAndSettle({ wallet, symbol }, orderId);
        cancelled.push(orderId);
      }
      return cancelled;
    } finally {
      await followWithProtection({ wallet, symbol });
    }
  });
