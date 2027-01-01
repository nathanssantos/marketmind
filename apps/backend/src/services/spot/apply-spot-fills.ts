import type { EntryOrderType } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { and, asc, eq } from 'drizzle-orm';
import type { db as database } from '../../db';
import { tradeExecutions, type Order, type TradeExecution } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { generateEntityId } from '../../utils/id';
import { recordTradeResult } from '../income-events/synthesizePaperClose';
import { logger } from '../../logging/logger';
import { breakevenPriceFor } from '../trading/breakeven-price';
import { closingColumnsOf, type CloseExecutionPatch } from '../wallets/wallet-broadcast';
import type { SpotFills } from './spot-order-fills';

export type Transaction = Parameters<Parameters<typeof database.transaction>[0]>[0];

export type SpotTradeChange =
  | { kind: 'OPENED'; trade: TradeExecution }
  | { kind: 'INCREASED'; trade: TradeExecution; addedQuantity: number; addedPrice: number }
  | { kind: 'REDUCED'; trade: TradeExecution; soldQuantity: number; exitPrice: number; pnl: number }
  | { kind: 'CLOSED'; trade: TradeExecution; result: CloseExecutionPatch }
  | { kind: 'ENTRY_ENDED'; trade: TradeExecution };

export interface FillsToApply {
  tx: Transaction;
  order: Order;
  fresh: SpotFills;
}

export interface SaleToApply extends FillsToApply {
  whole: SpotFills;
  stepSize: number;
}

const ENTRY_TYPE_BY_ORDER_TYPE: Record<string, EntryOrderType> = {
  LIMIT: 'LIMIT',
  LIMIT_MAKER: 'LIMIT',
  STOP_LOSS: 'STOP_MARKET',
  STOP_LOSS_LIMIT: 'STOP_MARKET',
  TAKE_PROFIT: 'TAKE_PROFIT_MARKET',
  TAKE_PROFIT_LIMIT: 'TAKE_PROFIT_MARKET',
};

export const findOpenSpotTrade = async (tx: Pick<Transaction, 'select'>, { walletId, symbol }: Pick<Order, 'walletId' | 'symbol'>): Promise<TradeExecution | undefined> => {
  const [trade] = await tx
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.marketType, 'SPOT'),
        eq(tradeExecutions.side, 'LONG'),
        eq(tradeExecutions.status, 'open'),
      ),
    )
    .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.id))
    .limit(1);
  return trade;
};

const findWaitingEntry = async (tx: Transaction, { walletId, orderId }: Order): Promise<TradeExecution | undefined> => {
  const [waiting] = await tx
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.entryOrderId, orderId), eq(tradeExecutions.status, 'pending')))
    .limit(1);
  return waiting;
};

const updateTrade = async (tx: Transaction, id: string, columns: Partial<TradeExecution>): Promise<TradeExecution> => {
  const [updated] = await tx.update(tradeExecutions).set({ ...columns, updatedAt: new Date() }).where(eq(tradeExecutions.id, id)).returning();
  if (!updated) throw new Error(`Trade ${id} is gone`);
  return updated;
};

const levelsOfTheFirstPart = async (tx: Transaction, { stopLoss, takeProfit, restOfExecutionId }: TradeExecution): Promise<Partial<TradeExecution>> => {
  if (!restOfExecutionId) return {};
  const [firstPart] = await tx
    .select({ stopLoss: tradeExecutions.stopLoss, takeProfit: tradeExecutions.takeProfit })
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, restOfExecutionId))
    .limit(1);
  if (!firstPart) return {};
  return {
    stopLoss: stopLoss ?? firstPart.stopLoss,
    takeProfit: takeProfit ?? firstPart.takeProfit,
    originalStopLoss: stopLoss ?? firstPart.stopLoss,
  };
};

const openTrade = async ({ tx, order, fresh }: FillsToApply, waiting: TradeExecution | undefined): Promise<TradeExecution> => {
  const entryPrice = fresh.averagePrice.toString();
  const openedAt = new Date();
  const columns = {
    status: 'open',
    entryPrice,
    quantity: roundToDecimals(fresh.quantity - fresh.feeInBaseAsset).toString(),
    entryFee: fresh.feeInQuoteAsset.toString(),
    breakevenPrice: breakevenPriceFor('SPOT', 'LONG', fresh.averagePrice),
    highestPriceSinceEntry: entryPrice,
    lowestPriceSinceEntry: entryPrice,
    openedAt,
  };
  if (waiting) return updateTrade(tx, waiting.id, { ...columns, ...(await levelsOfTheFirstPart(tx, waiting)) });

  const [opened] = await tx
    .insert(tradeExecutions)
    .values({
      ...columns,
      id: generateEntityId(),
      userId: order.userId,
      walletId: order.walletId,
      symbol: order.symbol,
      side: 'LONG',
      marketType: 'SPOT',
      leverage: 1,
      entryOrderId: order.orderId,
      entryOrderType: ENTRY_TYPE_BY_ORDER_TYPE[order.type] ?? 'MARKET',
      setupId: order.setupId,
      setupType: order.setupType,
      stopLoss: order.stopLossIntent,
      takeProfit: order.takeProfitIntent,
      originalStopLoss: order.stopLossIntent,
    })
    .returning();
  if (!opened) throw new Error(`The trade of order ${order.orderId} was not stored`);
  return opened;
};

const levelsBroughtBy = async ({ tx, order, fresh }: FillsToApply): Promise<Partial<TradeExecution>> => {
  const isFirstFill = Number(order.executedQty) === fresh.quantity;
  if (!isFirstFill) return {};
  const waiting = await findWaitingEntry(tx, order);
  const stopLoss = waiting ? waiting.stopLoss : order.stopLossIntent;
  const takeProfit = waiting ? waiting.takeProfit : order.takeProfitIntent;
  return { ...(stopLoss === null ? {} : { stopLoss }), ...(takeProfit === null ? {} : { takeProfit }) };
};

const increaseTrade = async (purchase: FillsToApply, trade: TradeExecution): Promise<TradeExecution> => {
  const { tx, fresh } = purchase;
  const heldQuantity = parseFloat(trade.quantity);
  const received = fresh.quantity - fresh.feeInBaseAsset;
  const quantity = roundToDecimals(heldQuantity + received);
  const entryPrice = roundToDecimals((heldQuantity * parseFloat(trade.entryPrice) + received * fresh.averagePrice) / quantity);
  return updateTrade(tx, trade.id, {
    quantity: quantity.toString(),
    entryPrice: entryPrice.toString(),
    entryFee: (parseFloat(trade.entryFee ?? '0') + fresh.feeInQuoteAsset).toString(),
    breakevenPrice: breakevenPriceFor('SPOT', 'LONG', entryPrice),
    ...(await levelsBroughtBy(purchase)),
  });
};

export const applyPurchase = async (purchase: FillsToApply): Promise<SpotTradeChange[]> => {
  const { tx, order, fresh } = purchase;
  if (fresh.quantity === 0) return [];

  const held = await findOpenSpotTrade(tx, order);
  if (held) return [{ kind: 'INCREASED', trade: await increaseTrade(purchase, held), addedQuantity: fresh.quantity, addedPrice: fresh.averagePrice }];
  return [{ kind: 'OPENED', trade: await openTrade(purchase, await findWaitingEntry(tx, order)) }];
};

export const settleWaitingEntry = async (tx: Transaction, order: Order, hasEnded: boolean): Promise<SpotTradeChange[]> => {
  const waiting = await findWaitingEntry(tx, order);
  if (!waiting) return [];
  if (order.status === 'FILLED') {
    await tx.delete(tradeExecutions).where(eq(tradeExecutions.id, waiting.id));
    return [{ kind: 'ENTRY_ENDED', trade: { ...waiting, status: 'cancelled', closedAt: new Date() } }];
  }
  if (hasEnded) return [{ kind: 'ENTRY_ENDED', trade: await updateTrade(tx, waiting.id, { status: 'cancelled', closedAt: new Date() }) }];

  const quantityLeft = roundToDecimals(Number(order.origQty) - Number(order.executedQty));
  if (quantityLeft !== parseFloat(waiting.quantity)) await updateTrade(tx, waiting.id, { quantity: quantityLeft.toString() });
  return [];
};

const exitReasonOf = ({ stopLossOrderId, takeProfitOrderId }: TradeExecution, orderId: string): Pick<CloseExecutionPatch, 'exitReason' | 'exitSource'> => {
  if (orderId === stopLossOrderId) return { exitReason: 'STOP_LOSS', exitSource: 'ALGORITHM' };
  if (orderId === takeProfitOrderId) return { exitReason: 'TAKE_PROFIT', exitSource: 'ALGORITHM' };
  return { exitReason: 'MANUAL_CLOSE', exitSource: 'MANUAL' };
};

const pnlOf = (entryPrice: number, exit: { quantity: number; exitPrice: number; entryFee: number; exitFee: number }) =>
  calculatePnl({ entryPrice, side: 'LONG', marketType: 'SPOT', ...exit });

export const applySale = async ({ tx, order, fresh, whole, stepSize }: SaleToApply): Promise<SpotTradeChange[]> => {
  if (fresh.quantity === 0) return [];
  const trade = await findOpenSpotTrade(tx, order);
  if (!trade) {
    logger.warn({ walletId: order.walletId, symbol: order.symbol, orderId: order.orderId, quantity: fresh.quantity }, '[SpotLedger] A sale filled with no open trade to reduce');
    return [];
  }

  const heldQuantity = parseFloat(trade.quantity);
  const entryPrice = parseFloat(trade.entryPrice);
  const heldEntryFee = parseFloat(trade.entryFee ?? '0');
  const soldQuantity = Math.min(heldQuantity, fresh.quantity);
  const exitFee = fresh.feeInQuoteAsset * (soldQuantity / fresh.quantity);
  const quantityLeft = Math.max(0, roundToDecimals(heldQuantity - soldQuantity - fresh.feeInBaseAsset));
  const cannotBeSold = quantityLeft < stepSize || quantityLeft === 0;
  const entryFee = cannotBeSold ? heldEntryFee : heldEntryFee * (soldQuantity / heldQuantity);
  const { grossPnl, netPnl } = pnlOf(entryPrice, { quantity: soldQuantity, exitPrice: fresh.averagePrice, entryFee, exitFee });
  const partialClosePnl = parseFloat(trade.partialClosePnl ?? '0');
  await recordTradeResult(
    { walletId: trade.walletId, userId: trade.userId, executionId: trade.id, symbol: trade.symbol, grossPnl, totalFees: entryFee + exitFee },
    { source: 'binance', executor: tx },
  );

  if (!cannotBeSold) {
    const reduced = await updateTrade(tx, trade.id, {
      quantity: quantityLeft.toString(),
      entryFee: (heldEntryFee - entryFee).toString(),
      partialClosePnl: (partialClosePnl + netPnl).toString(),
    });
    return [{ kind: 'REDUCED', trade: reduced, soldQuantity, exitPrice: fresh.averagePrice, pnl: netPnl }];
  }

  const soldBeforeByThisOrder = roundToDecimals(whole.quantity - fresh.quantity);
  const quantity = roundToDecimals(soldBeforeByThisOrder + soldQuantity);
  const entryFeeOfTheOrder = heldEntryFee * (quantity / soldQuantity);
  const exitFeeOfTheOrder = whole.feeInQuoteAsset - fresh.feeInQuoteAsset + exitFee;
  const { pnlPercent } = pnlOf(entryPrice, { quantity, exitPrice: whole.averagePrice, entryFee: entryFeeOfTheOrder, exitFee: exitFeeOfTheOrder });
  const result: CloseExecutionPatch = {
    ...exitReasonOf(trade, order.orderId),
    exitPrice: whole.averagePrice,
    exitOrderId: order.orderId,
    quantity,
    pnl: partialClosePnl + netPnl,
    pnlPercent,
    entryFee: entryFeeOfTheOrder,
    exitFee: exitFeeOfTheOrder,
    fees: entryFeeOfTheOrder + exitFeeOfTheOrder,
  };
  await updateTrade(tx, trade.id, closingColumnsOf(result));
  return [{ kind: 'CLOSED', trade, result }];
};
