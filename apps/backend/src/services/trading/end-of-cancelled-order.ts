import type { MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, type Wallet } from '../../db/schema';
import { isOrderNotFound } from '../binance-errors';
import { createBinanceFuturesClient } from '../binance-futures-client';
import { withinReadLimit } from '../bounded-exchange-call';
import { logger, serializeError } from '../logger';
import { createMarketClient, type CancelOrderResult } from '../market-client-factory';
import { openPendingSpotEntry } from '../user-stream/open-spot-entry';
import { cancelPendingEntryOrder } from '../user-stream/pending-entry-order-cancel';
import { getWebSocketService } from '../websocket';
import { cancelLiveConditionalEntry, errorOfTheExchange, isEntryOrder } from './cancel-live-conditional-entry';
import {
  ENDED_ORDER_STATUSES,
  endingOf,
  readEndedEntryOrder,
  settleCancelledLiveEntry,
  storeEndOfEntryOrder,
  type EndOfLiveEntryOrder,
  type EndingOfAnOrder,
} from './cancelled-live-entry';

export type CancelAnswer = 'CANCELED' | 'EXECUTED' | 'NOT_CONFIRMED';

export interface EndOfCancelledOrder {
  answer: CancelAnswer;
  areRowsLeftAsTheyAre: boolean;
}

interface OrderToCancel {
  wallet: Wallet;
  symbol: string;
  orderId: string;
}

const CONDITIONAL_TYPES: ReadonlySet<string> = new Set(['STOP_MARKET', 'TAKE_PROFIT_MARKET']);
const EXCHANGE_THAT_REPORTS_NO_FILLS = 'INTERACTIVE_BROKERS';
const CANCELLED: EndOfCancelledOrder = { answer: 'CANCELED', areRowsLeftAsTheyAre: false };
const EXECUTED: EndOfCancelledOrder = { answer: 'EXECUTED', areRowsLeftAsTheyAre: true };
const NOT_CONFIRMED: EndOfCancelledOrder = { answer: 'NOT_CONFIRMED', areRowsLeftAsTheyAre: true };

const answerFor = (ending: EndingOfAnOrder, wasStillOpen: boolean): CancelAnswer => {
  if (ending === 'CANCELLED') return 'CANCELED';
  return ending === 'EXECUTED_IN_PART' && wasStillOpen ? 'CANCELED' : 'EXECUTED';
};

const endedBeforeTheCancel = (ended: EndOfLiveEntryOrder): EndOfCancelledOrder => {
  const ending = endingOf(ended);
  return { answer: answerFor(ending, false), areRowsLeftAsTheyAre: ending === 'EXECUTED' };
};

const cancelOnTheExchange = async ({ wallet, symbol, orderId }: OrderToCancel, marketType: MarketType): Promise<CancelOrderResult | null> => {
  try {
    return await createMarketClient(wallet, marketType).cancelOrder(symbol, orderId);
  } catch (error) {
    if (isOrderNotFound(error)) return null;
    throw error;
  }
};

const readUnlessItFails = async (order: OrderToCancel, read: () => Promise<EndOfLiveEntryOrder | null>): Promise<EndOfLiveEntryOrder | null> => {
  try {
    return await read();
  } catch (error) {
    logger.warn(
      { walletId: order.wallet.id, symbol: order.symbol, orderId: order.orderId, error: serializeError(error) },
      '[CancelOrder] How the order ended could not be read'
    );
    return null;
  }
};

const endOfSpotOrder = ({ status, origQty, executedQty, avgPrice }: Omit<CancelOrderResult, 'orderId' | 'symbol'>): EndOfLiveEntryOrder | null => {
  const orderQuantity = Number(origQty);
  const executedQuantity = Number(executedQty);
  const averagePrice = Number(avgPrice ?? 0);
  if (!ENDED_ORDER_STATUSES.has(status) || !Number.isFinite(orderQuantity) || !Number.isFinite(executedQuantity)) return null;
  return { status, orderQuantity, executedQuantity, averagePrice };
};

const readEndedSpotOrder = async ({ wallet, symbol, orderId }: OrderToCancel): Promise<EndOfLiveEntryOrder | null> => {
  const recentOrders = await withinReadLimit(createMarketClient(wallet, 'SPOT').getAllOrders(symbol));
  const order = recentOrders.find((candidate) => candidate.orderId === orderId);
  return order ? endOfSpotOrder(order) : null;
};

const openSpotPart = async (order: OrderToCancel, ended: EndOfLiveEntryOrder): Promise<void> => {
  const walletId = order.wallet.id;
  await openPendingSpotEntry({ walletId, orderId: order.orderId, price: ended.averagePrice, quantity: ended.executedQuantity });
  await storeEndOfEntryOrder(order, ended);
  getWebSocketService()?.emitOrderCancelled(walletId, order.orderId);
};

const cancelLiveSpotOrder = async (order: OrderToCancel): Promise<EndOfCancelledOrder> => {
  const cancelled = await cancelOnTheExchange(order, 'SPOT');
  if (cancelled && order.wallet.exchange === EXCHANGE_THAT_REPORTS_NO_FILLS) return CANCELLED;
  const ended = (cancelled && endOfSpotOrder(cancelled)) ?? await readUnlessItFails(order, () => readEndedSpotOrder(order));
  if (!ended) return NOT_CONFIRMED;
  const ending = endingOf(ended);
  if (ending === 'CANCELLED') return CANCELLED;
  if (ending === 'EXECUTED') {
    await storeEndOfEntryOrder(order, ended);
    return EXECUTED;
  }
  if (ended.averagePrice <= 0) return NOT_CONFIRMED;
  await openSpotPart(order, ended);
  return { answer: answerFor(ending, cancelled !== null), areRowsLeftAsTheyAre: true };
};

const cancelLiveFuturesOrder = async (order: OrderToCancel): Promise<EndOfCancelledOrder> => {
  const wasStillOpen = (await cancelOnTheExchange(order, 'FUTURES')) !== null;
  const settlement = await settleCancelledLiveEntry(order);
  if (settlement === 'LEFT_TO_ORDER_SYNC') return NOT_CONFIRMED;
  if (settlement !== 'NO_PENDING_ENTRY') return { answer: answerFor(settlement, wasStillOpen), areRowsLeftAsTheyAre: true };
  if (wasStillOpen) return CANCELLED;
  const ended = await readUnlessItFails(order, () => readEndedEntryOrder(order));
  return ended ? endedBeforeTheCancel(ended) : NOT_CONFIRMED;
};

const cancelLiveConditionalOrder = async (order: OrderToCancel): Promise<EndOfCancelledOrder> => {
  if (await isEntryOrder(order)) {
    await cancelLiveConditionalEntry(order);
    return CANCELLED;
  }
  const { wallet, symbol, orderId } = order;
  const cancel = await cancelPendingEntryOrder({ apiClient: createBinanceFuturesClient(wallet), walletId: wallet.id, symbol, orderId, isConditional: true });
  if (cancel.outcome === 'CANCELLED') return CANCELLED;
  if (cancel.outcome === 'ALREADY_TRIGGERED') return EXECUTED;
  if (isOrderNotFound(cancel.error)) return NOT_CONFIRMED;
  throw errorOfTheExchange(cancel.error);
};

const readStoredOrder = async ({ wallet, orderId }: Pick<OrderToCancel, 'wallet' | 'orderId'>) => {
  const [stored] = await db.select().from(orders).where(and(eq(orders.walletId, wallet.id), eq(orders.orderId, orderId))).limit(1);
  return stored;
};

export const cancelLiveOrder = async (order: OrderToCancel, marketType: MarketType): Promise<EndOfCancelledOrder> => {
  if (marketType === 'SPOT') return cancelLiveSpotOrder(order);
  const stored = await readStoredOrder(order);
  return stored && CONDITIONAL_TYPES.has(stored.type) ? cancelLiveConditionalOrder(order) : cancelLiveFuturesOrder(order);
};

export const answerForAnEndedPaperOrder = async (order: Pick<OrderToCancel, 'wallet' | 'orderId'>): Promise<CancelAnswer> => {
  const stored = await readStoredOrder(order);
  if (stored?.status === 'FILLED') return 'EXECUTED';
  return stored && ENDED_ORDER_STATUSES.has(stored.status) ? 'CANCELED' : 'NOT_CONFIRMED';
};
