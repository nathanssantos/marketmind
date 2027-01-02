import type { EntryOrderType, MarketType, PositionSide } from '@marketmind/types';
import { calculateLiquidationPrice, getDefaultFee } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { and, eq } from 'drizzle-orm';
import { PAPER_TRADING } from '../../constants/paper-trading';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { announceCancelledLevelsOfReversal } from '../executions/position-reversed-notice';
import { closeExecutionAndBroadcast, incrementWalletBalanceAndBroadcast } from '../wallets/wallet-broadcast';
import { getWebSocketService } from '../websocket';
import { breakevenPriceFor } from './breakeven-price';

export type OrderSide = 'BUY' | 'SELL';

export interface PaperFill {
  userId: string;
  walletId: string;
  symbol: string;
  side: OrderSide;
  marketType: MarketType;
  quantity: number;
  price: number;
  orderId: string;
  entryOrderType: EntryOrderType;
  reduceOnly: boolean;
  leverage: number;
  setupId?: string | null;
  setupType?: string | null;
  stopLoss?: string | null;
  takeProfit?: string | null;
  pendingExecutionId?: string;
}

export const toPositionSide = (side: OrderSide): PositionSide => (side === 'BUY' ? 'LONG' : 'SHORT');

export const oppositeOf = (side: PositionSide): PositionSide => (side === 'LONG' ? 'SHORT' : 'LONG');

export const formatQuantity = (quantity: number): string => quantity.toFixed(PAPER_TRADING.QUANTITY_DECIMALS);

const takerFee = (notional: number, marketType: MarketType): number => notional * getDefaultFee(marketType, 'TAKER');

export const isAboveZero = (quantity: number): boolean => quantity > PAPER_TRADING.QUANTITY_EPSILON;

export const totalQuantity = (executions: TradeExecution[]): number =>
  executions.reduce((sum, execution) => sum + parseFloat(execution.quantity), 0);

export const findOpenExecutions = (
  walletId: string,
  symbol: string,
  marketType: MarketType,
  side: PositionSide,
): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.marketType, marketType),
        eq(tradeExecutions.side, side),
        eq(tradeExecutions.status, 'open'),
      ),
    )
    .orderBy(tradeExecutions.openedAt);

const liquidationPriceFor = (
  marketType: MarketType,
  side: PositionSide,
  entryPrice: number,
  quantity: number,
  leverage: number,
): string | null => {
  if (marketType !== 'FUTURES' || leverage <= 1) return null;
  return calculateLiquidationPrice({ entryPrice, quantity, leverage, side }).toString();
};

const reduceExecution = async (execution: TradeExecution, maxQuantity: number, exitPrice: number): Promise<number> => {
  const executionQuantity = parseFloat(execution.quantity);
  const closedQuantity = Math.min(executionQuantity, maxQuantity);
  const closedShare = closedQuantity / executionQuantity;
  const remainingQuantity = executionQuantity - closedQuantity;
  const isFullClose = !isAboveZero(remainingQuantity);
  const marketType: MarketType = execution.marketType === 'SPOT' ? 'SPOT' : 'FUTURES';
  const entryPrice = parseFloat(execution.entryPrice);
  const recordedEntryFee = execution.entryFee
    ? parseFloat(execution.entryFee)
    : takerFee(entryPrice * executionQuantity, marketType);
  const entryFee = recordedEntryFee * closedShare;
  const exitFee = takerFee(exitPrice * closedQuantity, marketType);

  const { netPnl, pnlPercent } = calculatePnl({
    entryPrice,
    exitPrice,
    quantity: closedQuantity,
    side: execution.side,
    marketType,
    leverage: execution.leverage ?? PAPER_TRADING.DEFAULT_LEVERAGE,
    accumulatedFunding: isFullClose ? parseFloat(execution.accumulatedFunding ?? '0') : 0,
    entryFee,
    exitFee,
  });

  if (isFullClose) {
    await closeExecutionAndBroadcast(execution, {
      exitPrice,
      exitReason: 'MANUAL_CLOSE',
      exitSource: 'MANUAL',
      pnl: netPnl + parseFloat(execution.partialClosePnl ?? '0'),
      pnlPercent,
      fees: entryFee + exitFee,
      entryFee,
      exitFee,
    });
    return closedQuantity;
  }

  const [reduced] = await db
    .update(tradeExecutions)
    .set({
      quantity: formatQuantity(remainingQuantity),
      partialClosePnl: (parseFloat(execution.partialClosePnl ?? '0') + netPnl).toString(),
      entryFee: (recordedEntryFee - entryFee).toString(),
      updatedAt: new Date(),
    })
    .where(and(eq(tradeExecutions.id, execution.id), eq(tradeExecutions.status, 'open')))
    .returning();

  if (!reduced) return 0;

  await incrementWalletBalanceAndBroadcast(execution.walletId, netPnl);
  getWebSocketService()?.emitPositionUpdate(execution.walletId, reduced);

  return closedQuantity;
};

const discardPendingExecution = async (walletId: string, pendingExecutionId: string): Promise<void> => {
  const [discarded] = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', closedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, pendingExecutionId), eq(tradeExecutions.status, 'pending')))
    .returning();

  if (discarded) getWebSocketService()?.emitPositionUpdate(walletId, discarded);
};

const increasePosition = async (primary: TradeExecution, fill: PaperFill, quantity: number): Promise<void> => {
  const marketType = fill.marketType;
  const primaryQuantity = parseFloat(primary.quantity);
  const mergedQuantity = primaryQuantity + quantity;
  const mergedEntryPrice = (primaryQuantity * parseFloat(primary.entryPrice) + quantity * fill.price) / mergedQuantity;
  const leverage = primary.leverage ?? PAPER_TRADING.DEFAULT_LEVERAGE;
  const mergedEntryFee = parseFloat(primary.entryFee ?? '0') + takerFee(fill.price * quantity, marketType);

  const [merged] = await db
    .update(tradeExecutions)
    .set({
      quantity: formatQuantity(mergedQuantity),
      entryPrice: mergedEntryPrice.toString(),
      entryFee: mergedEntryFee.toString(),
      liquidationPrice: liquidationPriceFor(marketType, primary.side, mergedEntryPrice, mergedQuantity, leverage),
      breakevenPrice: breakevenPriceFor(marketType, primary.side, mergedEntryPrice),
      stopLoss: fill.stopLoss ?? primary.stopLoss,
      takeProfit: fill.takeProfit ?? primary.takeProfit,
      updatedAt: new Date(),
    })
    .where(eq(tradeExecutions.id, primary.id))
    .returning();

  if (fill.pendingExecutionId) await discardPendingExecution(fill.walletId, fill.pendingExecutionId);
  if (merged) getWebSocketService()?.emitPositionUpdate(fill.walletId, merged);
};

const openPosition = async (fill: PaperFill, quantity: number): Promise<void> => {
  const side = toPositionSide(fill.side);
  const openedAt = new Date();
  const openFields = {
    status: 'open',
    entryPrice: fill.price.toString(),
    quantity: formatQuantity(quantity),
    entryFee: takerFee(fill.price * quantity, fill.marketType).toString(),
    leverage: fill.leverage,
    liquidationPrice: liquidationPriceFor(fill.marketType, side, fill.price, quantity, fill.leverage),
    breakevenPrice: breakevenPriceFor(fill.marketType, side, fill.price),
    highestPriceSinceEntry: fill.price.toString(),
    lowestPriceSinceEntry: fill.price.toString(),
    openedAt,
    updatedAt: openedAt,
  };

  const [opened] = fill.pendingExecutionId
    ? await db
        .update(tradeExecutions)
        .set(openFields)
        .where(and(eq(tradeExecutions.id, fill.pendingExecutionId), eq(tradeExecutions.status, 'pending')))
        .returning()
    : await db
        .insert(tradeExecutions)
        .values({
          ...openFields,
          id: generateEntityId(),
          userId: fill.userId,
          walletId: fill.walletId,
          symbol: fill.symbol,
          side,
          marketType: fill.marketType,
          entryOrderId: fill.orderId,
          entryOrderType: fill.entryOrderType,
          setupId: fill.setupId,
          setupType: fill.setupType,
          stopLoss: fill.stopLoss,
          takeProfit: fill.takeProfit,
          originalStopLoss: fill.stopLoss,
        })
        .returning();

  if (opened) getWebSocketService()?.emitPositionUpdate(fill.walletId, opened);
};

export const applyPaperFill = async (fill: PaperFill): Promise<void> => {
  const side = toPositionSide(fill.side);
  const oppositeExecutions = await findOpenExecutions(fill.walletId, fill.symbol, fill.marketType, oppositeOf(side));

  let remainingQuantity = fill.quantity;
  for (const execution of oppositeExecutions) {
    if (!isAboveZero(remainingQuantity)) break;
    remainingQuantity -= await reduceExecution(execution, remainingQuantity, fill.price);
  }

  const opensPosition = isAboveZero(remainingQuantity) && !fill.reduceOnly && !(fill.marketType === 'SPOT' && fill.side === 'SELL');
  if (!opensPosition) {
    if (fill.pendingExecutionId) await discardPendingExecution(fill.walletId, fill.pendingExecutionId);
    return;
  }

  announceCancelledLevelsOfReversal({ walletId: fill.walletId, symbol: fill.symbol, newSide: side, closedEntries: oppositeExecutions });

  const [primary] = await findOpenExecutions(fill.walletId, fill.symbol, fill.marketType, side);
  if (primary) {
    await increasePosition(primary, fill, remainingQuantity);
    return;
  }

  await openPosition(fill, remainingQuantity);
};
