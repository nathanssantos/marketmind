import type { USDMClient } from 'binance';
import { DEAD_ALGO_ORDER_STATUSES } from '../../constants/algo-orders';
import type { Order, TradeExecution } from '../../db/schema';
import { conflict } from '../../utils/trpc-errors';
import { guardBinanceCall } from '../binance/binance-api-cache';
import {
  createBinanceFuturesClient,
  findFuturesAlgoOrderByClientId,
  findFuturesOrderByClientId,
  getConfiguredLeverage,
  getPosition,
  type FuturesAlgoOrder,
} from '../binance/binance-futures-client';
import { ORDER_LOOKUP_LIMIT_MS, withinReadLimit, withinTimeLimit } from '../binance/bounded-exchange-call';
import { walletQueries } from '../database/walletQueries';
import { logger, serializeError } from '../../logging/logger';
import { isConditionalOrderType } from '../order-sync/order-sync-matching';
import { findPlaceOfOrder, type PlaceOfOrder } from '../position-sync/position-opening-order';
import { withoutFloatNoise } from '../user-stream/entry-order-rows';
import { handleEndedEntryOrder } from '../user-stream/handle-ended-entry-order';
import { handleEntryPart } from '../user-stream/handle-entry-part';
import { cancelPendingEntryOrder } from '../user-stream/pending-entry-order-cancel';
import { FEE_NOT_REPORTED } from './cancelled-live-entry';
import {
  announceRestingEntry,
  findMovedEntryOf,
  findMoveInDoubtOf,
  forgetEntryInDoubt,
  giveOrderToEntryInDoubt,
  listEntriesInDoubt,
  MOVED_ENTRY_IN_DOUBT,
  sideOfEntry,
} from './entry-in-doubt';
import { cancelEntryWithoutOrder } from './move-live-entry';
import { holdsSide } from './position-to-close';
import { ORDER_MAY_HAVE_BEEN_PLACED } from './submit-outcome-recovery';

const NOT_TRIGGERED = 'NEW';
const CHECK_INTERVAL_MS = 15_000;
export const ABSENCE_IS_CERTAIN_AFTER_MS = 15_000;
const WORKING_STATUSES: ReadonlySet<string> = new Set(['NEW', 'PARTIALLY_FILLED']);

type EntryCheck = 'CONFIRMED' | 'NEVER_ARRIVED' | 'STILL_IN_DOUBT';

interface ExecutedOrder {
  orderId: string;
  executedQuantity: number;
}

interface OrderFound {
  orderId: string;
  status: string;
  orderQuantity: number;
  executedQuantity: number;
  averagePrice: number;
  placedByTheTrigger?: ExecutedOrder;
}

const readOrderPlacedByTheTrigger = async (client: USDMClient, { algoId, symbol, algoStatus }: FuturesAlgoOrder): Promise<ExecutedOrder | undefined> => {
  if (algoStatus === NOT_TRIGGERED) return undefined;
  const { actualOrderId } = await guardBinanceCall(() => withinTimeLimit(client.getAlgoOrder({ algoId: Number(algoId) }), ORDER_LOOKUP_LIMIT_MS));
  const orderId = Number(actualOrderId);
  if (!Number.isFinite(orderId) || orderId <= 0) return undefined;
  const { executedQty } = await guardBinanceCall(() => withinTimeLimit(client.getOrder({ symbol, orderId }), ORDER_LOOKUP_LIMIT_MS));
  return { orderId: String(orderId), executedQuantity: parseFloat(String(executedQty)) };
};

const findOnExchange = async (client: USDMClient, { orderId: clientOrderId, symbol, type }: Order): Promise<OrderFound | null> => {
  if (isConditionalOrderType(type)) {
    const found = await withinTimeLimit(findFuturesAlgoOrderByClientId(client, clientOrderId), ORDER_LOOKUP_LIMIT_MS);
    if (!found || DEAD_ALGO_ORDER_STATUSES.has(found.algoStatus)) return null;
    return {
      orderId: found.algoId,
      status: 'NEW',
      orderQuantity: parseFloat(found.quantity),
      executedQuantity: 0,
      averagePrice: 0,
      placedByTheTrigger: await readOrderPlacedByTheTrigger(client, found),
    };
  }
  const found = await findFuturesOrderByClientId(client, { symbol, clientOrderId });
  return found && {
    orderId: found.orderId,
    status: found.status,
    orderQuantity: parseFloat(found.origQty),
    executedQuantity: parseFloat(found.executedQty),
    averagePrice: parseFloat(found.avgPrice),
  };
};

const cancelMovedEntry = async (client: USDMClient, order: Order): Promise<void> => {
  if (order.status !== MOVED_ENTRY_IN_DOUBT) return;
  const entry = await findMovedEntryOf(order);
  if (entry) await cancelEntryWithoutOrder({ apiClient: client, walletId: order.walletId, executionId: entry.id });
};

const wasJustSent = ({ time }: Order): boolean => Date.now() - (time ?? 0) < ABSENCE_IS_CERTAIN_AFTER_MS;

const settleAbsence = async (client: USDMClient, order: Order): Promise<EntryCheck> => {
  if (wasJustSent(order)) return 'STILL_IN_DOUBT';
  if (!(await forgetEntryInDoubt(order))) return 'CONFIRMED';
  logger.warn({ walletId: order.walletId, symbol: order.symbol, clientOrderId: order.orderId }, '[EntryInDoubt] The exchange never got this entry, forgotten');
  await cancelMovedEntry(client, order);
  return 'NEVER_ARRIVED';
};

const openWhatWasExecuted = async (order: Order, found: OrderFound, pendingExecutionId: string): Promise<void> => {
  const { walletId, symbol } = order;
  const { orderId, orderQuantity, executedQuantity, averagePrice, status } = found;
  const { binanceFuturesUserStreamService: ctx } = await import('../binance/binance-futures-user-stream');
  const report = { ctx, walletId, symbol, orderId, orderQuantity, executedQuantity, averagePrice, ...FEE_NOT_REPORTED };
  if (!WORKING_STATUSES.has(status)) return handleEndedEntryOrder({ ...report, status });
  await handleEntryPart({ ...report, pendingExecutionId, lastFilledPrice: averagePrice, filledAt: Date.now(), mayBeCountedAlready: true });
};

const isOver = ({ status, placedByTheTrigger }: OrderFound): boolean => !!placedByTheTrigger || !WORKING_STATUSES.has(status);

const quantityToOpen = ({ status, orderQuantity, executedQuantity }: OrderFound, isHeld: boolean): number | null => {
  if (executedQuantity > 0 && isHeld) return orderQuantity;
  return WORKING_STATUSES.has(status) ? withoutFloatNoise(orderQuantity - executedQuantity) : null;
};

const readHeldPosition = async (client: USDMClient, order: Order): Promise<{ positionAmt: number; positionSide: string } | null> => {
  const position = await withinReadLimit(getPosition(client, order.symbol));
  return holdsSide(position, sideOfEntry(order)) ? { positionAmt: parseFloat(position.positionAmt), positionSide: position.positionSide } : null;
};

const findPlaceOfExecutedOrder = async (client: USDMClient, order: Order, executed: ExecutedOrder): Promise<PlaceOfOrder> => {
  const held = await readHeldPosition(client, order);
  if (!held) return 'BEFORE_THE_POSITION';
  const place = await findPlaceOfOrder({ client, symbol: order.symbol, ...held, ...executed });
  const heldAfterwards = await readHeldPosition(client, order);
  return heldAfterwards?.positionAmt === held.positionAmt ? place : 'NOT_KNOWN';
};

const forgetEntryOfAPastPosition = async (client: USDMClient, order: Order, { orderId }: OrderFound): Promise<EntryCheck> => {
  if (!(await forgetEntryInDoubt(order))) return 'CONFIRMED';
  logger.warn({ walletId: order.walletId, symbol: order.symbol, clientOrderId: order.orderId, orderId }, '[EntryInDoubt] The position this entry opened is already closed, entry forgotten');
  await cancelMovedEntry(client, order);
  return 'CONFIRMED';
};

const settleOrderOfAGoneEntry = async (client: USDMClient, order: Order, found: OrderFound): Promise<EntryCheck> => {
  const { walletId, symbol } = order;
  const { orderId, executedQuantity } = found;
  const store = (status: string) => giveOrderToEntryInDoubt(order, { orderId, status, executedQty: String(executedQuantity), quantityToOpen: null });
  if (isOver(found)) {
    await store(found.status);
    return 'CONFIRMED';
  }

  logger.warn({ walletId, symbol, orderId }, '[EntryInDoubt] The moved entry was cancelled meanwhile, cancelling its new order');
  const { outcome } = await cancelPendingEntryOrder({ apiClient: client, walletId, symbol, orderId, isConditional: isConditionalOrderType(order.type) });
  if (outcome === 'NOT_CANCELLED') return 'STILL_IN_DOUBT';
  await store(outcome === 'CANCELLED' ? 'CANCELED' : found.status);
  return 'CONFIRMED';
};

const settleFound = async (client: USDMClient, order: Order, found: OrderFound): Promise<EntryCheck> => {
  const { walletId, symbol } = order;
  const { orderId, status, executedQuantity, placedByTheTrigger } = found;
  const executed = placedByTheTrigger ?? { orderId, executedQuantity };
  const place = executed.executedQuantity > 0 ? await findPlaceOfExecutedOrder(client, order, executed) : null;
  if (place === 'NOT_KNOWN' || (place === 'BEFORE_THE_POSITION' && wasJustSent(order))) return 'STILL_IN_DOUBT';
  if (place === 'BEFORE_THE_POSITION' && isOver(found)) return forgetEntryOfAPastPosition(client, order, found);

  const isHeld = executedQuantity > 0 && place === 'IN_THE_POSITION';
  const quantity = quantityToOpen(found, isHeld);
  const leverage = await withinReadLimit(getConfiguredLeverage(client, symbol)).catch(() => undefined);

  const { isTakenHere, isEntryGone, executionId } = await giveOrderToEntryInDoubt(order, {
    orderId, status, executedQty: String(executedQuantity), quantityToOpen: quantity === null ? null : String(quantity), leverage,
    isWholeEntryInThePosition: place === 'IN_THE_POSITION' && isOver(found),
  });
  if (isEntryGone) return settleOrderOfAGoneEntry(client, order, found);
  if (!isTakenHere) return 'CONFIRMED';

  if (executionId) await (isHeld ? openWhatWasExecuted(order, found, executionId) : announceRestingEntry(walletId, executionId));
  else if (quantity === null) await cancelMovedEntry(client, order);
  return 'CONFIRMED';
};

const checkEntry = async (order: Order): Promise<EntryCheck> => {
  try {
    const wallet = await walletQueries.getById(order.walletId);
    const client = createBinanceFuturesClient(wallet);
    const found = await findOnExchange(client, order);
    return found ? await settleFound(client, order, found) : await settleAbsence(client, order);
  } catch (error) {
    logger.warn({ walletId: order.walletId, symbol: order.symbol, clientOrderId: order.orderId, error: serializeError(error) }, '[EntryInDoubt] Entry could not be checked, trying again later');
    return 'STILL_IN_DOUBT';
  }
};

const checksUnderWay = new Map<string, Promise<EntryCheck>>();

const confirmEntryInDoubt = (order: Order): Promise<EntryCheck> => {
  const underWay = checksUnderWay.get(order.orderId);
  if (underWay) return underWay;
  const check = checkEntry(order).finally(() => checksUnderWay.delete(order.orderId));
  checksUnderWay.set(order.orderId, check);
  return check;
};

export const confirmEntriesInDoubt = async (): Promise<void> => {
  const entries = await listEntriesInDoubt();
  await Promise.all(entries.map(confirmEntryInDoubt));
};

export const confirmOrderOfMovedEntry = async (entry: TradeExecution): Promise<void> => {
  const move = await findMoveInDoubtOf(entry);
  if (move && await confirmEntryInDoubt(move) === 'STILL_IN_DOUBT') throw conflict(ORDER_MAY_HAVE_BEEN_PLACED);
};

let checkTimer: ReturnType<typeof setInterval> | undefined;

export const startConfirmingEntriesInDoubt = (): void => {
  if (checkTimer) return;
  checkTimer = setInterval(() => {
    void confirmEntriesInDoubt().catch((error: unknown) => {
      logger.error({ error: serializeError(error) }, '[EntryInDoubt] Entries in doubt could not be listed');
    });
  }, CHECK_INTERVAL_MS);
};

