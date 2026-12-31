import type { MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, type Wallet } from '../../db/schema';
import { isOrderNotFound } from '../binance/binance-errors';
import { createBinanceFuturesClient } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { createMarketClient, type CancelOrderResult } from '../market-client-factory';
import type { SettledSpotOrder } from '../spot/settle-spot-order';
import { settleSpotOrder } from '../spot/spot-order-turn';
import { tellTheScreen } from '../executions/stored-execution-broadcast';
import { cancelPendingEntryOrder } from '../user-stream/pending-entry-order-cancel';
import { cancelLiveConditionalEntry, isEntryOrder } from './cancel-live-conditional-entry';
import {
  endingOf,
  readEndedEntryOrder,
  settleCancelledLiveEntry,
  type EndOfLiveEntryOrder,
  type EndingOfAnOrder,
} from './cancelled-live-entry';
import { ENDED_ORDER_STATUSES } from './ended-order-statuses';
import { errorOfTheExchange } from '../binance/binance-error-handler';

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

const cancelLiveSpotOrder = async (order: OrderToCancel): Promise<EndOfCancelledOrder> => {
  const cancelled = await cancelOnTheExchange(order, 'SPOT');
  if (order.wallet.exchange === EXCHANGE_THAT_REPORTS_NO_FILLS) return cancelled ? CANCELLED : NOT_CONFIRMED;

  let settled: SettledSpotOrder | null;
  try {
    settled = await settleSpotOrder(order);
  } catch (error) {
    logger.warn({ walletId: order.wallet.id, symbol: order.symbol, orderId: order.orderId, error: serializeError(error) }, '[CancelOrder] How the order ended could not be read');
    return NOT_CONFIRMED;
  }
  if (!settled) return cancelled ? CANCELLED : NOT_CONFIRMED;
  if (!settled.hasEnded) return NOT_CONFIRMED;
  const { status, origQty, executedQty } = settled.order;
  const ending = endingOf({ status, orderQuantity: Number(origQty), executedQuantity: Number(executedQty), averagePrice: 0 });
  if (ending !== 'CANCELLED') tellTheScreen(order.wallet.id, (socket) => socket.emitOrderCancelled(order.wallet.id, order.orderId));
  return ending === 'CANCELLED' ? CANCELLED : { answer: answerFor(ending, cancelled !== null), areRowsLeftAsTheyAre: true };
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
