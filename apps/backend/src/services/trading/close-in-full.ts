import type { FuturesOrder, FuturesPosition, PositionSide } from '@marketmind/types';
import { calculateTotalFees } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import type { USDMClient } from 'binance';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { formatQuantityForBinance, roundToDecimals } from '../../utils/formatters';
import { internalServerError } from '../../utils/trpc-errors';
import { guardBinanceCall } from '../binance-api-cache';
import { toFuturesOrder } from '../binance-futures-orders';
import { isOrderNotFound, isReduceOnlyRejected } from '../binance-errors';
import { convertStoredEntryFee, quoteAssetOfFuturesSymbol } from '../commission-in-quote-asset';
import { logger, serializeError } from '../logger';
import { buildLeftoverClosedNotification, buildLeftoverNotClosedNotification } from '../user-stream/emit-position-toast';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import { closeExecutionAndBroadcast } from '../wallet-broadcast';
import { getWebSocketService } from '../websocket';
import { bookEntriesAtClosedQuantity, holdsSide, splitQuantity } from './position-to-close';
import { recordExitOrder } from './exit-order-record';
import { readFinalOrder } from './reverse-live-position';
import { generateFuturesClientOrderId, isSubmitOutcomeUnknown, submitRecoveringUnknownOutcome } from './submit-outcome-recovery';

const CLOSE_NOT_CONFIRMED = 'The exchange did not confirm the close, so the trade stays open with its protection.';
const LEFTOVER_CLOSE_NOT_CONFIRMED = 'The exchange did not confirm the order that closes it';
const LEFTOVER_FILLED_IN_PART = 'The market order was not filled in full';

interface FuturesClose {
  wallet: Wallet;
  getClient: () => USDMClient;
  symbol: string;
  position: FuturesPosition;
  stepSize?: string;
  readPosition: () => Promise<FuturesPosition | null>;
  submit: (order: { quantity: string; newClientOrderId: string }) => Promise<FuturesOrder>;
}

interface ReducedEntry {
  execution: TradeExecution;
  closedQuantity: number;
}

export type FuturesCloseOutcome = 'CLOSED' | 'REST_STILL_OPEN' | 'REST_ALREADY_GONE';

export interface CloseTotals {
  exitPrice: number;
  grossPnl: number;
  fees: number;
  margin: number;
}

export interface FuturesCloseResult {
  outcome: FuturesCloseOutcome;
  orders: [FuturesOrder, ...FuturesOrder[]];
  closedInParts: CloseTotals | null;
}

interface PartialFill {
  close: FuturesClose;
  quantityHeld: number;
  order: FuturesOrder;
}

export const sideOf = ({ positionAmt }: FuturesPosition): PositionSide => (parseFloat(positionAmt) > 0 ? 'LONG' : 'SHORT');

const openEntriesOf = ({ wallet, symbol, position }: FuturesClose): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, wallet.id),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.side, sideOf(position)),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
    ))
    .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.id));

const bookPartialFill = async ({ close, quantityHeld, order }: PartialFill): Promise<ReducedEntry[]> => {
  const { wallet, symbol, position } = close;
  const filledQuantity = parseFloat(order.executedQty);
  const exitPrice = parseFloat(order.avgPrice);
  const openEntries = await openEntriesOf(close);
  const heldEntries = bookEntriesAtClosedQuantity({
    symbol,
    entries: openEntries.map(({ entryPrice, quantity }) => ({ entryPrice: parseFloat(entryPrice), quantity: parseFloat(quantity) })),
    closedQuantity: quantityHeld,
    exchangeEntryPrice: position.entryPrice,
  });
  const closedQuantities = splitQuantity(heldEntries.map(({ quantity }) => quantity), filledQuantity);
  const reducedEntries: ReducedEntry[] = [];

  for (const [index, entry] of openEntries.entries()) {
    const held = heldEntries[index];
    const closedQuantity = closedQuantities[index];
    if (!held || closedQuantity === undefined) continue;

    const { grossPnl } = calculatePnl({ entryPrice: held.entryPrice, exitPrice, quantity: closedQuantity, side: entry.side, marketType: 'FUTURES' });
    const { exitFee } = calculateTotalFees(0, exitPrice * closedQuantity, { marketType: 'FUTURES' });
    const [reduced] = await db
      .update(tradeExecutions)
      .set({
        quantity: roundToDecimals(held.quantity - closedQuantity).toString(),
        entryPrice: held.entryPrice.toString(),
        partialClosePnl: sql`coalesce(${tradeExecutions.partialClosePnl}, 0) + ${(grossPnl - exitFee).toString()}`,
        updatedAt: new Date(),
      })
      .where(and(eq(tradeExecutions.id, entry.id), eq(tradeExecutions.status, 'open')))
      .returning();
    if (!reduced) continue;

    reducedEntries.push({ execution: reduced, closedQuantity });
    getWebSocketService()?.emitPositionUpdate(wallet.id, reduced);
  }
  return reducedEntries;
};

const findByClientId = async ({ getClient, symbol }: FuturesClose, clientOrderId: string): Promise<FuturesOrder | null> => {
  try {
    const found = await guardBinanceCall(() => getClient().getOrder({ symbol, origClientOrderId: clientOrderId }));
    return toFuturesOrder(found);
  } catch (error) {
    if (isOrderNotFound(error)) return null;
    throw error;
  }
};

const submitAndReadFinal = async (close: FuturesClose, quantity: string): Promise<FuturesOrder | null> => {
  const clientOrderId = generateFuturesClientOrderId();
  const order = await submitRecoveringUnknownOutcome({
    clientOrderId,
    submit: () => close.submit({ quantity, newClientOrderId: clientOrderId }),
    findSubmitted: () => findByClientId(close, clientOrderId),
  });
  return readFinalOrder({ getClient: close.getClient, symbol: close.symbol, order });
};

const averagePriceOf = (orders: FuturesOrder[]): number => {
  const filled = orders.reduce((total, { executedQty }) => total + parseFloat(executedQty), 0);
  const cost = orders.reduce((total, { executedQty, avgPrice }) => total + parseFloat(executedQty) * parseFloat(avgPrice), 0);
  return filled > 0 ? roundToDecimals(cost / filled) : 0;
};

const totalsOf = (orders: FuturesOrder[], entries: ReducedEntry[], restIsClosed: boolean): CloseTotals => {
  const exitPrice = averagePriceOf(orders);
  const totals: CloseTotals = { exitPrice, grossPnl: 0, fees: 0, margin: 0 };
  for (const { execution, closedQuantity } of entries) {
    const quantity = closedQuantity + (restIsClosed ? parseFloat(execution.quantity) : 0);
    const entryPrice = parseFloat(execution.entryPrice);
    const { grossPnl, totalFees } = calculatePnl({ entryPrice, exitPrice, quantity, side: execution.side, marketType: 'FUTURES' });
    totals.grossPnl += grossPnl;
    totals.fees += totalFees;
    totals.margin += (entryPrice * quantity) / (execution.leverage ?? 1);
  }
  return totals;
};

type AnsweredEntryFees = Map<string, number>;

const startReadingEntryFees = ({ getClient }: FuturesClose, entries: ReducedEntry[]): AnsweredEntryFees => {
  const answered: AnsweredEntryFees = new Map();
  for (const { execution } of entries) {
    convertStoredEntryFee(getClient(), execution)
      .then((entryFee) => answered.set(execution.id, entryFee))
      .catch((error: unknown) => logger.warn({ executionId: execution.id, error: serializeError(error) }, 'Entry fee could not be converted, an estimate is used'));
  }
  return answered;
};

interface RestToBook {
  close: FuturesClose;
  orders: [FuturesOrder, FuturesOrder];
  entries: ReducedEntry[];
  entryFees: AnsweredEntryFees;
}

const bookTheRest = async ({ close, orders, entries, entryFees }: RestToBook): Promise<void> => {
  const { getClient, symbol } = close;
  const [, lastOrder] = orders;
  const lastPrice = parseFloat(lastOrder.avgPrice);
  const exitPrice = averagePriceOf(orders);

  for (const { execution, closedQuantity } of entries) {
    const entryPrice = parseFloat(execution.entryPrice);
    const quantity = parseFloat(execution.quantity);
    const paidEntryFee = entryFees.get(execution.id) ?? 0;
    const entryFee = paidEntryFee > 0 ? paidEntryFee : calculateTotalFees(entryPrice * (quantity + closedQuantity), 0, { marketType: 'FUTURES' }).entryFee;
    const { exitFee } = calculateTotalFees(0, lastPrice * quantity, { marketType: 'FUTURES' });
    const { netPnl, pnlPercent } = calculatePnl({
      entryPrice,
      exitPrice: lastPrice,
      quantity,
      side: execution.side,
      marketType: 'FUTURES',
      leverage: execution.leverage ?? 1,
      accumulatedFunding: parseFloat(execution.accumulatedFunding ?? '0'),
      entryFee,
      exitFee,
    });

    const { closed } = await closeExecutionAndBroadcast(execution, {
      exitPrice,
      exitOrderId: lastOrder.orderId,
      exitReason: 'MANUAL_CLOSE',
      exitSource: 'MANUAL',
      pnl: netPnl + parseFloat(execution.partialClosePnl ?? '0'),
      pnlPercent,
      fees: entryFee + exitFee,
      entryFee,
      ...(execution.commissionAsset ? { commissionAsset: quoteAssetOfFuturesSymbol(symbol) } : {}),
      exitFee,
    }, { exchangeReportsBalance: true });
    if (!closed) {
      await db
        .update(tradeExecutions)
        .set({ exitPrice: exitPrice.toString(), exitOrderId: lastOrder.orderId, updatedAt: new Date() })
        .where(and(eq(tradeExecutions.id, execution.id), eq(tradeExecutions.status, 'closed')));
    }

    await cancelStoredProtectionOrders(getClient(), execution);
  }
};

const fitProtectionToTheRest = async ({ wallet, symbol }: FuturesClose, entries: ReducedEntry[]): Promise<void> => {
  const { binanceFuturesUserStreamService } = await import('../binance-futures-user-stream');
  for (const { execution } of entries) {
    if (execution.stopLoss || execution.takeProfit) binanceFuturesUserStreamService.scheduleDebouncedSlTpUpdate(execution.id, wallet.id, symbol);
  }
};

interface LeftoverClose {
  close: FuturesClose;
  quantityLeft: number;
}

type LeftoverAnswer =
  | { outcome: 'ORDER_ENDED'; order: FuturesOrder; quantitySent: number }
  | { outcome: 'ALREADY_GONE' }
  | { outcome: 'NOT_CLOSED'; quantity: number; reason: string };

const isPositionGone = async ({ position, readPosition, symbol }: FuturesClose): Promise<boolean> => {
  try {
    return !holdsSide(await readPosition(), sideOf(position));
  } catch (error) {
    logger.warn({ symbol, error: serializeError(error) }, 'Position could not be read after the exchange refused to reduce it');
    return false;
  }
};

const closeLeftover = async ({ close, quantityLeft }: LeftoverClose): Promise<LeftoverAnswer> => {
  const { position, readPosition, stepSize, symbol } = close;
  let current: FuturesPosition | null;
  try {
    current = await readPosition();
  } catch (error) {
    logger.error({ symbol, quantityLeft, error: serializeError(error) }, 'Position could not be read after a close that filled in part');
    return { outcome: 'NOT_CLOSED', quantity: quantityLeft, reason: serializeError(error) };
  }
  if (!holdsSide(current, sideOf(position))) return { outcome: 'ALREADY_GONE' };

  const quantity = Math.min(quantityLeft, Math.abs(parseFloat(current.positionAmt)));
  try {
    const quantitySent = formatQuantityForBinance(quantity, stepSize);
    const order = await submitAndReadFinal(close, quantitySent);
    return order
      ? { outcome: 'ORDER_ENDED', order, quantitySent: parseFloat(quantitySent) }
      : { outcome: 'NOT_CLOSED', quantity, reason: LEFTOVER_CLOSE_NOT_CONFIRMED };
  } catch (error) {
    if (isReduceOnlyRejected(error) && await isPositionGone(close)) return { outcome: 'ALREADY_GONE' };
    logger.error({ symbol, quantity, error: serializeError(error) }, 'What a close left on the exchange could not be closed');
    return { outcome: 'NOT_CLOSED', quantity, reason: isSubmitOutcomeUnknown(error) ? LEFTOVER_CLOSE_NOT_CONFIRMED : serializeError(error) };
  }
};

export const closeInFull = async (close: FuturesClose): Promise<FuturesCloseResult> => {
  const { position, stepSize, symbol, wallet } = close;
  const quantitySent = formatQuantityForBinance(Math.abs(parseFloat(position.positionAmt)), stepSize);
  const quantityHeld = parseFloat(quantitySent);

  const firstOrder = await submitAndReadFinal(close, quantitySent);
  if (!firstOrder) throw internalServerError(CLOSE_NOT_CONFIRMED);

  const quantityLeft = roundToDecimals(quantityHeld - parseFloat(firstOrder.executedQty));
  if (quantityLeft <= 0) return { outcome: 'CLOSED', orders: [firstOrder], closedInParts: null };

  await recordExitOrder({ wallet, marketType: 'FUTURES', order: firstOrder });
  const entries = await bookPartialFill({ close, quantityHeld, order: firstOrder });
  const entryFees = startReadingEntryFees(close, entries);
  const leftover = await closeLeftover({ close, quantityLeft });
  const afterTheFirst = totalsOf([firstOrder], entries, false);
  if (leftover.outcome === 'ALREADY_GONE') return { outcome: 'REST_ALREADY_GONE', orders: [firstOrder], closedInParts: afterTheFirst };

  const socket = getWebSocketService();
  if (leftover.outcome === 'NOT_CLOSED') {
    socket?.emitNotification(wallet.id, buildLeftoverNotClosedNotification({ symbol, quantity: String(leftover.quantity), reason: leftover.reason }));
    await fitProtectionToTheRest(close, entries);
    return { outcome: 'REST_STILL_OPEN', orders: [firstOrder], closedInParts: afterTheFirst };
  }

  const { order: secondOrder } = leftover;
  await recordExitOrder({ wallet, marketType: 'FUTURES', order: secondOrder });
  const orders: [FuturesOrder, FuturesOrder] = [firstOrder, secondOrder];
  const stillLeft = roundToDecimals(leftover.quantitySent - parseFloat(secondOrder.executedQty));
  if (stillLeft <= 0) {
    await bookTheRest({ close, orders, entries, entryFees });
    socket?.emitNotification(wallet.id, buildLeftoverClosedNotification({ symbol, quantity: String(leftover.quantitySent) }));
    return { outcome: 'CLOSED', orders, closedInParts: totalsOf(orders, entries, true) };
  }

  const entriesReducedAgain = await bookPartialFill({ close, quantityHeld: leftover.quantitySent, order: secondOrder });
  socket?.emitNotification(wallet.id, buildLeftoverNotClosedNotification({ symbol, quantity: String(stillLeft), reason: LEFTOVER_FILLED_IN_PART }));
  await fitProtectionToTheRest(close, entriesReducedAgain);
  const closedInBoth = entriesReducedAgain.map(({ execution, closedQuantity }) => ({
    execution,
    closedQuantity: closedQuantity + (entries.find((entry) => entry.execution.id === execution.id)?.closedQuantity ?? 0),
  }));
  return { outcome: 'REST_STILL_OPEN', orders, closedInParts: totalsOf(orders, closedInBoth, false) };
};
