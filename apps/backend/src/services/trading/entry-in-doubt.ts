import type { PositionSide, ProtectionMode } from '@marketmind/types';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { logger, serializeError } from '../logger';
import { isConditionalOrderType } from '../order-sync-matching';
import { readPendingEntry } from '../user-stream/entry-order-rows';
import { getWebSocketService } from '../websocket';
import { isFuturesClientOrderIdIssuedByTheApp, SubmitOutcomeUnreadError } from './submit-outcome-recovery';

export const NEW_ENTRY_IN_DOUBT = 'UNCONFIRMED';
export const MOVED_ENTRY_IN_DOUBT = 'UNCONFIRMED_MOVE';
export const STATUSES_IN_DOUBT = [NEW_ENTRY_IN_DOUBT, MOVED_ENTRY_IN_DOUBT];

export interface EntrySentByTheTicket {
  wallet: Pick<Wallet, 'id' | 'userId'>;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  quantity: string;
  price?: string | null;
  stopLoss?: string | null;
  takeProfit?: string | null;
  protectionMode?: ProtectionMode | null;
  setupId?: string;
  setupType?: string;
  isMove?: boolean;
}

export interface ConfirmedOrder {
  orderId: string;
  status: string;
  executedQty: string;
  quantityToOpen: string | null;
  leverage?: number;
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const isInDoubt = () => inArray(orders.status, STATUSES_IN_DOUBT);

export const listEntriesInDoubt = (): Promise<Order[]> => db.select().from(orders).where(isInDoubt());

const findEntryInDoubt = async (walletId: string, clientOrderId: string): Promise<Order | undefined> => {
  const [entry] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, clientOrderId), isInDoubt()))
    .limit(1);
  return entry;
};

export const keepEntryInDoubt = async (error: unknown, entry: EntrySentByTheTicket): Promise<void> => {
  if (!(error instanceof SubmitOutcomeUnreadError)) return;
  const { wallet, symbol, side, type, quantity, price, stopLoss, takeProfit, protectionMode, setupId, setupType, isMove } = entry;
  const { clientOrderId } = error;
  const now = Date.now();
  try {
    await db.insert(orders).values({
      orderId: clientOrderId, userId: wallet.userId, walletId: wallet.id, symbol, side, type, price, origQty: quantity, executedQty: '0',
      status: isMove ? MOVED_ENTRY_IN_DOUBT : NEW_ENTRY_IN_DOUBT, time: now, updateTime: now, marketType: 'FUTURES', reduceOnly: false,
      stopLossIntent: stopLoss, takeProfitIntent: takeProfit, protectionMode, setupId, setupType,
    });
    logger.warn({ walletId: wallet.id, symbol, clientOrderId }, '[EntryInDoubt] Entry not confirmed by the exchange, kept with its levels until it is');
  } catch (storeError) {
    logger.error({ walletId: wallet.id, symbol, clientOrderId, stopLoss, takeProfit, error: serializeError(storeError) }, '[EntryInDoubt] Entry not confirmed by the exchange could not be kept');
  }
};

export const sideOfEntry = ({ side }: Pick<Order, 'side'>): PositionSide => (side === 'BUY' ? 'LONG' : 'SHORT');

const isSameNumber = (first: string | null, second: string | null): boolean => parseFloat(first ?? '') === parseFloat(second ?? '');

const isMovedTo = (entry: TradeExecution, order: Order): boolean =>
  entry.side === sideOfEntry(order) && isSameNumber(entry.entryPrice, order.price) && isSameNumber(entry.quantity, order.origQty);

const listEntriesWithoutOrder = (transaction: Pick<Transaction, 'select'>, { walletId, symbol }: Pick<Order, 'walletId' | 'symbol'>): Promise<TradeExecution[]> =>
  transaction
    .select()
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.status, 'pending'),
      eq(tradeExecutions.marketType, 'FUTURES'),
      isNull(tradeExecutions.entryOrderId),
    ));

export const findMovedEntryOf = async (order: Order): Promise<TradeExecution | undefined> =>
  (await listEntriesWithoutOrder(db, order)).find((entry) => isMovedTo(entry, order));

export const findMoveInDoubtOf = async (entry: TradeExecution): Promise<Order | undefined> => {
  if (entry.status !== 'pending' || entry.entryOrderId || entry.marketType !== 'FUTURES') return undefined;
  const moves = await db
    .select()
    .from(orders)
    .where(and(eq(orders.walletId, entry.walletId), eq(orders.symbol, entry.symbol), eq(orders.status, MOVED_ENTRY_IN_DOUBT)));
  return moves.find((order) => isMovedTo(entry, order));
};

const levelsOfTheTrade = ({ protectionMode, stopLossIntent, takeProfitIntent }: Order): Partial<TradeExecution> =>
  protectionMode === 'INDEPENDENT' ? {} : { stopLoss: stopLossIntent, takeProfit: takeProfitIntent };

const hasOpenTradeOnTheOtherSide = async (transaction: Transaction, order: Order): Promise<boolean> => {
  const [opposite] = await transaction
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, order.walletId),
      eq(tradeExecutions.symbol, order.symbol),
      eq(tradeExecutions.side, sideOfEntry(order) === 'LONG' ? 'SHORT' : 'LONG'),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
    ))
    .limit(1);
  return !!opposite;
};

const entryTypeOf = (type: string): TradeExecution['entryOrderType'] =>
  (type === 'MARKET' || isConditionalOrderType(type) ? type : 'LIMIT') as TradeExecution['entryOrderType'];

const holdPendingEntry = async (transaction: Transaction, order: Order, confirmed: ConfirmedOrder & { quantityToOpen: string }): Promise<string | null> => {
  const { orderId, quantityToOpen: quantity, leverage } = confirmed;
  const updatePending = async (id: string): Promise<string> => {
    await transaction
      .update(tradeExecutions)
      .set({ ...levelsOfTheTrade(order), entryOrderId: orderId, quantity, updatedAt: new Date() })
      .where(eq(tradeExecutions.id, id));
    return id;
  };

  const [pendingOfOrder] = await transaction
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, order.walletId), eq(tradeExecutions.entryOrderId, orderId), eq(tradeExecutions.status, 'pending')))
    .limit(1);
  if (pendingOfOrder) return updatePending(pendingOfOrder.id);

  if (order.status === MOVED_ENTRY_IN_DOUBT) {
    const moved = (await listEntriesWithoutOrder(transaction, order)).find((entry) => isMovedTo(entry, order));
    return moved ? updatePending(moved.id) : null;
  }

  if (await hasOpenTradeOnTheOtherSide(transaction, order)) {
    await transaction.update(orders).set({ reduceOnly: true }).where(and(eq(orders.walletId, order.walletId), eq(orders.orderId, orderId)));
    return null;
  }

  const id = generateEntityId();
  await transaction.insert(tradeExecutions).values({
    id, userId: order.userId, walletId: order.walletId, symbol: order.symbol, side: sideOfEntry(order), entryOrderId: orderId,
    entryPrice: order.price ?? '0', limitEntryPrice: order.price, quantity, status: 'pending', openedAt: new Date(),
    entryOrderType: entryTypeOf(order.type), marketType: 'FUTURES', leverage, ...levelsOfTheTrade(order),
    originalStopLoss: levelsOfTheTrade(order).stopLoss,
  });
  return id;
};

export interface ConfirmedEntry {
  isTakenHere: boolean;
  executionId: string | null;
}

const announceOrderFound = async (walletId: string, orderId: string): Promise<void> => {
  try {
    const [found] = await db.select().from(orders).where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId))).limit(1);
    if (found) getWebSocketService()?.emitOrderCreated(walletId, found);
  } catch (error) {
    logger.warn({ walletId, orderId, error: serializeError(error) }, '[EntryInDoubt] Order found on the exchange not announced to the screen');
  }
};

export const announceRestingEntry = async (walletId: string, executionId: string): Promise<void> => {
  try {
    const entry = await readPendingEntry(executionId);
    if (entry) getWebSocketService()?.emitPositionUpdate(walletId, entry);
  } catch (error) {
    logger.warn({ walletId, executionId, error: serializeError(error) }, '[EntryInDoubt] Entry found on the exchange not announced to the screen');
  }
};

const storeConfirmedEntry = (order: Order, confirmed: ConfirmedOrder): Promise<ConfirmedEntry> =>
  db.transaction(async (transaction) => {
    const [taken] = await transaction
      .delete(orders)
      .where(and(eq(orders.walletId, order.walletId), eq(orders.orderId, order.orderId), isInDoubt()))
      .returning();
    if (!taken) return { isTakenHere: false, executionId: null };

    const { orderId, status, executedQty, quantityToOpen } = confirmed;
    const { stopLossIntent, takeProfitIntent, protectionMode } = taken;
    await transaction
      .insert(orders)
      .values({ ...taken, orderId, status, executedQty, updateTime: Date.now() })
      .onConflictDoUpdate({ target: orders.orderId, set: { stopLossIntent, takeProfitIntent, protectionMode, status, executedQty }, setWhere: eq(orders.walletId, order.walletId) });
    const executionId = quantityToOpen === null ? null : await holdPendingEntry(transaction, taken, { ...confirmed, quantityToOpen });
    logger.info({ walletId: order.walletId, symbol: order.symbol, clientOrderId: order.orderId, orderId, status, executionId }, '[EntryInDoubt] Entry found on the exchange');
    return { isTakenHere: true, executionId };
  });

export const giveOrderToEntryInDoubt = async (order: Order, confirmed: ConfirmedOrder): Promise<ConfirmedEntry> => {
  const entry = await storeConfirmedEntry(order, confirmed);
  if (entry.isTakenHere) await announceOrderFound(order.walletId, confirmed.orderId);
  return entry;
};

export const forgetEntryInDoubt = async ({ walletId, orderId }: Pick<Order, 'walletId' | 'orderId'>): Promise<boolean> => {
  const forgotten = await db
    .delete(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId), isInDoubt()))
    .returning({ orderId: orders.orderId });
  return forgotten.length > 0;
};

interface OrderReport {
  walletId: string;
  clientOrderId: string;
  orderId: string;
  isStillResting: boolean;
}

export const takeReportOfEntryInDoubt = async ({ walletId, clientOrderId, orderId, isStillResting }: OrderReport): Promise<void> => {
  try {
    if (!isFuturesClientOrderIdIssuedByTheApp(clientOrderId)) return;
    const entry = await findEntryInDoubt(walletId, clientOrderId);
    if (!entry) return;
    const { executionId } = await giveOrderToEntryInDoubt(entry, { orderId, status: 'NEW', executedQty: '0', quantityToOpen: entry.origQty });
    if (executionId && isStillResting) await announceRestingEntry(walletId, executionId);
  } catch (error) {
    logger.error({ walletId, clientOrderId, orderId, error: serializeError(error) }, '[EntryInDoubt] Report of an entry in doubt not taken, left to the next check');
  }
};
