import type { USDMClient } from 'binance';
import { and, eq, isNull, or } from 'drizzle-orm';
import { ALGO_ORDER_DEFAULTS, DEAD_ALGO_ORDER_STATUSES } from '../../constants/algo-orders';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { internalServerError, notFound } from '../../utils/trpc-errors';
import {
  createBinanceFuturesClient,
  findFuturesAlgoOrderByClientId,
  findFuturesOrderByClientId,
  submitFuturesAlgoOrder,
  submitFuturesOrder,
} from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { isConditionalOrderType } from '../order-sync/order-sync-matching';
import { runEntryMove } from '../user-stream/entry-move';
import { readPendingEntry } from '../user-stream/entry-order-rows';
import { handleEntryPart, waitForPartsUnderWay } from '../user-stream/handle-entry-part';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import { cancelPendingEntryOrder } from '../user-stream/pending-entry-order-cancel';
import { getWebSocketService } from '../websocket';
import { takeTurn, withWriteLock, type RequestTurn } from '../executions/write-op-mutex';
import { cancelLiveConditionalEntry } from './cancel-live-conditional-entry';
import { FEE_NOT_REPORTED, readEndedEntryOrder, storeEndOfEntryOrder } from './cancelled-live-entry';
import { keepEntryInDoubt } from './entry-in-doubt';
import { refuseEntryPassedByAClose } from './entry-behind-close';
import { generateFuturesClientOrderId, SubmitOutcomeUnreadError, submitRecoveringUnknownOutcome } from './submit-outcome-recovery';
import { errorOfTheExchange } from '../binance/binance-error-handler';

const ENTRY_NOT_PLACED_AGAIN = 'Failed to create new entry order';

export interface LiveEntryMove {
  wallet: Wallet;
  executionId: string;
  symbol: string;
  newPrice: string;
}

export interface MovedEntry {
  oldOrderId: string;
  newOrderId: string;
  quantity: string;
}

interface MoveInProgress extends LiveEntryMove {
  apiClient: USDMClient;
  side: 'BUY' | 'SELL';
  isConditional: boolean;
  newClientOrderId: string;
  turn: RequestTurn;
}

type OrderRow = typeof orders.$inferInsert;
type PlacedOrder = Omit<OrderRow, 'userId' | 'walletId' | 'executedQty' | 'status' | 'marketType' | 'protectionMode' | 'stopLossIntent' | 'takeProfitIntent'>;

const cancelEntryOrder = async ({ wallet, apiClient, symbol, isConditional }: MoveInProgress, orderId: string): Promise<void> => {
  if (isConditional) return cancelLiveConditionalEntry({ wallet, symbol, orderId });

  const cancel = await cancelPendingEntryOrder({ apiClient, walletId: wallet.id, symbol, orderId, isConditional });
  if (cancel.outcome === 'NOT_CANCELLED') throw errorOfTheExchange(cancel.error);
};

const openWhatTheCancelledOrderExecuted = async ({ wallet, symbol, executionId }: MoveInProgress, orderId: string): Promise<void> => {
  const entryOrder = { wallet, symbol, orderId };
  const ended = await readEndedEntryOrder(entryOrder).catch((error: unknown) => {
    throw errorOfTheExchange(error);
  });
  if (!ended) throw internalServerError(ENTRY_NOT_PLACED_AGAIN);

  if (ended.executedQuantity > 0) {
    const { binanceFuturesUserStreamService } = await import('../binance/binance-futures-user-stream');
    await handleEntryPart({
      ctx: binanceFuturesUserStreamService,
      walletId: wallet.id,
      symbol,
      orderId,
      pendingExecutionId: executionId,
      orderQuantity: ended.orderQuantity,
      executedQuantity: ended.executedQuantity,
      averagePrice: ended.averagePrice,
      lastFilledPrice: ended.averagePrice,
      filledAt: Date.now(),
      mayBeCountedAlready: true,
      ...FEE_NOT_REPORTED,
    });
  }
  await waitForPartsUnderWay(executionId);
  await storeEndOfEntryOrder(entryOrder, ended);
};

const pendingRowHolding = (executionId: string, orderId: string | null) =>
  and(
    eq(tradeExecutions.id, executionId),
    eq(tradeExecutions.status, 'pending'),
    orderId === null ? isNull(tradeExecutions.entryOrderId) : eq(tradeExecutions.entryOrderId, orderId),
  );

const detachCancelledOrder = async ({ executionId, newPrice }: MoveInProgress, orderId: string): Promise<TradeExecution> => {
  const [entry] = await db
    .update(tradeExecutions)
    .set({ entryOrderId: null, entryPrice: newPrice, limitEntryPrice: newPrice, entryFee: null, commissionAsset: null, updatedAt: new Date() })
    .where(pendingRowHolding(executionId, orderId))
    .returning();
  if (!entry) throw notFound('Pending trade execution');
  return entry;
};

const placeConditionalOrder = async ({ apiClient, symbol, side, newPrice, newClientOrderId }: MoveInProgress, entry: TradeExecution): Promise<PlacedOrder> => {
  const placed = await submitRecoveringUnknownOutcome({
    clientOrderId: newClientOrderId,
    submit: () => submitFuturesAlgoOrder(apiClient, {
      symbol,
      side,
      type: entry.entryOrderType as 'STOP_MARKET' | 'TAKE_PROFIT_MARKET',
      triggerPrice: newPrice,
      quantity: entry.quantity,
      workingType: ALGO_ORDER_DEFAULTS.workingType,
      priceProtect: ALGO_ORDER_DEFAULTS.priceProtect,
      clientAlgoId: newClientOrderId,
    }),
    findSubmitted: async () => {
      const found = await findFuturesAlgoOrderByClientId(apiClient, newClientOrderId);
      return found && !DEAD_ALGO_ORDER_STATUSES.has(found.algoStatus) ? found : null;
    },
  });
  return {
    orderId: placed.algoId,
    symbol: placed.symbol,
    side: placed.side,
    type: placed.type,
    price: placed.triggerPrice ?? newPrice,
    origQty: placed.quantity,
    time: placed.createTime,
    updateTime: placed.updateTime,
  };
};

const placeLimitOrder = async ({ apiClient, symbol, side, newPrice, newClientOrderId }: MoveInProgress, entry: TradeExecution): Promise<PlacedOrder> => {
  const placed = await submitRecoveringUnknownOutcome({
    clientOrderId: newClientOrderId,
    submit: () => submitFuturesOrder(apiClient, {
      symbol, side, type: 'LIMIT', quantity: entry.quantity, price: newPrice, timeInForce: 'GTC', newClientOrderId,
    }),
    findSubmitted: () => findFuturesOrderByClientId(apiClient, { symbol, clientOrderId: newClientOrderId }),
  });
  return {
    orderId: placed.orderId,
    symbol: placed.symbol,
    side: placed.side,
    type: placed.type,
    price: placed.price,
    origQty: placed.origQty,
    timeInForce: placed.timeInForce,
    time: placed.time,
    updateTime: placed.updateTime,
  };
};

const placeNewOrder = async (move: MoveInProgress, entry: TradeExecution): Promise<PlacedOrder> => {
  refuseEntryPassedByAClose({ walletId: move.wallet.id, symbol: move.symbol, turn: move.turn });
  return move.isConditional ? placeConditionalOrder(move, entry) : placeLimitOrder(move, entry);
};

const readProtectionOfTicket = async (entry: TradeExecution, orderId: string): Promise<Pick<OrderRow, 'protectionMode' | 'stopLossIntent' | 'takeProfitIntent'>> => {
  const [ticket] = await db
    .select({ protectionMode: orders.protectionMode, stopLossIntent: orders.stopLossIntent, takeProfitIntent: orders.takeProfitIntent })
    .from(orders)
    .where(and(eq(orders.walletId, entry.walletId), eq(orders.orderId, orderId)))
    .limit(1);
  return {
    protectionMode: ticket?.protectionMode,
    stopLossIntent: entry.stopLoss ?? ticket?.stopLossIntent,
    takeProfitIntent: entry.takeProfit ?? ticket?.takeProfitIntent,
  };
};

const attachNewOrder = async (entry: TradeExecution, placed: PlacedOrder, oldOrderId: string): Promise<void> => {
  const protection = await readProtectionOfTicket(entry, oldOrderId);
  await db
    .insert(orders)
    .values({ ...placed, ...protection, userId: entry.userId, walletId: entry.walletId, executedQty: '0', status: 'NEW', marketType: 'FUTURES' })
    .onConflictDoUpdate({ target: orders.orderId, set: protection });
  const [attached] = await db
    .update(tradeExecutions)
    .set({ entryOrderId: placed.orderId, updatedAt: new Date() })
    .where(or(pendingRowHolding(entry.id, null), pendingRowHolding(entry.id, placed.orderId)))
    .returning();
  if (!attached) throw notFound('Pending trade execution');
  broadcastStoredExecution(attached);
};

export const cancelEntryWithoutOrder = async ({ walletId, apiClient, executionId }: {
  walletId: string;
  apiClient: USDMClient;
  executionId: string;
}): Promise<void> => {
  const [cancelled] = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
    .where(pendingRowHolding(executionId, null))
    .returning();
  if (!cancelled) return;

  const wsService = getWebSocketService();
  wsService?.emitOrderUpdate(walletId, { id: cancelled.id, status: 'cancelled' });
  wsService?.emitPositionUpdate(walletId, cancelled);
  await cancelStoredProtectionOrders(apiClient, cancelled);
};

const withdrawNewOrder = async (move: MoveInProgress, orderId: string): Promise<void> => {
  try {
    await cancelEntryOrder(move, orderId);
  } catch (error) {
    logger.error(
      { walletId: move.wallet.id, symbol: move.symbol, executionId: move.executionId, orderId, error: serializeError(error) },
      '[MoveLiveEntry] The entry was gone when its new order was placed, and that order was not cancelled',
    );
    throw error;
  }
};

const replaceEntryOrder = async (move: MoveInProgress, oldOrderId: string): Promise<MovedEntry> => {
  await cancelEntryOrder(move, oldOrderId);
  if (!move.isConditional) await openWhatTheCancelledOrderExecuted(move, oldOrderId);
  const entry = await detachCancelledOrder(move, oldOrderId);

  const placed = await placeNewOrder(move, entry).catch(async (error: unknown) => {
    if (error instanceof SubmitOutcomeUnreadError) {
      const { protectionMode, stopLossIntent, takeProfitIntent } = await readProtectionOfTicket(entry, oldOrderId);
      await keepEntryInDoubt(error, {
        wallet: move.wallet, symbol: move.symbol, side: move.side, type: entry.entryOrderType ?? 'LIMIT', quantity: entry.quantity, price: move.newPrice,
        stopLoss: stopLossIntent, takeProfit: takeProfitIntent, protectionMode, isMove: true,
      });
      throw errorOfTheExchange(error);
    }
    logger.error(
      { walletId: entry.walletId, symbol: entry.symbol, executionId: entry.id, newClientOrderId: move.newClientOrderId, error: serializeError(error) },
      '[MoveLiveEntry] New order of a moved entry not placed, entry cancelled',
    );
    await cancelEntryWithoutOrder({ ...move, walletId: move.wallet.id });
    throw errorOfTheExchange(error);
  });

  try {
    await attachNewOrder(entry, placed, oldOrderId);
  } catch (error) {
    try {
      await withdrawNewOrder(move, placed.orderId);
    } finally {
      await cancelEntryWithoutOrder({ ...move, walletId: move.wallet.id });
    }
    throw error;
  }

  logger.info(
    { executionId: entry.id, symbol: entry.symbol, oldOrderId, newOrderId: placed.orderId, newPrice: move.newPrice, quantity: entry.quantity },
    '[MoveLiveEntry] Pending entry moved',
  );
  return { oldOrderId, newOrderId: placed.orderId, quantity: entry.quantity };
};

export const moveLiveEntry = (liveEntry: LiveEntryMove): Promise<MovedEntry> => {
  const { wallet, executionId, symbol } = liveEntry;
  const turn = takeTurn();
  return withWriteLock(wallet.id, symbol, async () => {
    const entry = await readPendingEntry(executionId);
    if (!entry) throw notFound('Pending trade execution');
    const { entryOrderId } = entry;
    if (!entryOrderId) throw notFound('Entry order');

    const move: MoveInProgress = {
      ...liveEntry,
      apiClient: createBinanceFuturesClient(wallet),
      side: entry.side === 'LONG' ? 'BUY' : 'SELL',
      isConditional: isConditionalOrderType(entry.entryOrderType),
      newClientOrderId: generateFuturesClientOrderId(),
      turn,
    };
    return runEntryMove(
      { walletId: wallet.id, symbol, orderId: entryOrderId, newClientOrderId: move.newClientOrderId },
      () => replaceEntryOrder(move, entryOrderId),
    );
  });
};
