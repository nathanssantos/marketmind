import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { tradeExecutions, wallets, type TradeExecution, type Wallet } from '../db/schema';
import { calculatePnl } from '@marketmind/utils';
import { cancelProtectionOrder } from './protection-orders';
import { logger } from './logger';

export const PROTECTION_ORDER_TYPES = {
  STOP_LOSS: 'STOP_MARKET',
  TAKE_PROFIT: 'TAKE_PROFIT_MARKET',
} as const;

export type ProtectionOrderField = 'stopLoss' | 'takeProfit';

export type LastSeenProtectionAlgoIds = Partial<Record<ProtectionOrderField, string>>;

export interface PnLResult {
  pnl: number;
  pnlPercent: number;
}

export function detectExitReason(
  side: PositionSide,
  entryPrice: number,
  exitPrice: number
): 'STOP_LOSS' | 'TAKE_PROFIT' {
  if (side === 'LONG') {
    return exitPrice < entryPrice ? 'STOP_LOSS' : 'TAKE_PROFIT';
  }
  return exitPrice > entryPrice ? 'STOP_LOSS' : 'TAKE_PROFIT';
}

export function calculatePnL(
  side: PositionSide,
  entryPrice: number,
  exitPrice: number,
  quantity: number,
  leverage: number,
  exitFee: number = 0,
  entryFee: number = 0,
  accumulatedFunding: number = 0
): PnLResult {
  const result = calculatePnl({
    entryPrice,
    exitPrice,
    quantity,
    side,
    marketType: 'FUTURES',
    leverage,
    accumulatedFunding,
    entryFee,
    exitFee,
  });
  return { pnl: result.netPnl, pnlPercent: result.pnlPercent };
}

const writeProtectionUpdates = async (
  executionId: string,
  updates: Partial<TradeExecution>,
  onlyWhileRowHolds?: LastSeenProtectionAlgoIds
): Promise<boolean> => {
  if (!onlyWhileRowHolds) {
    await db
      .update(tradeExecutions)
      .set(updates)
      .where(eq(tradeExecutions.id, executionId));
    return true;
  }

  const { stopLoss, takeProfit } = onlyWhileRowHolds;
  const updatedRows = await db
    .update(tradeExecutions)
    .set(updates)
    .where(
      and(
        eq(tradeExecutions.id, executionId),
        stopLoss === undefined ? undefined : eq(tradeExecutions.stopLossAlgoId, stopLoss),
        takeProfit === undefined ? undefined : eq(tradeExecutions.takeProfitAlgoId, takeProfit)
      )
    )
    .returning({ id: tradeExecutions.id });
  return updatedRows.length > 0;
};

export async function clearProtectionOrderIds(
  executionId: string,
  field: ProtectionOrderField | 'both',
  onlyWhileRowHolds?: LastSeenProtectionAlgoIds
): Promise<boolean> {
  const updates: Partial<TradeExecution> = { updatedAt: new Date() };

  if (field === 'stopLoss' || field === 'both') {
    updates.stopLossAlgoId = null;
    updates.stopLossOrderId = null;
    updates.stopLoss = null;
  }

  if (field === 'takeProfit' || field === 'both') {
    updates.takeProfitAlgoId = null;
    updates.takeProfitOrderId = null;
    updates.takeProfit = null;
  }

  const written = await writeProtectionUpdates(executionId, updates, onlyWhileRowHolds);

  logger.trace({ executionId, field, written }, '[ExecutionManager] Cleared protection order IDs');
  return written;
}

export async function updateProtectionOrderId(
  executionId: string,
  field: ProtectionOrderField,
  newAlgoId: string | null,
  newTriggerPrice?: number,
  onlyWhileRowHolds?: LastSeenProtectionAlgoIds
): Promise<boolean> {
  const updates: Partial<TradeExecution> = { updatedAt: new Date() };

  if (field === 'stopLoss') {
    updates.stopLossAlgoId = newAlgoId;
    if (newAlgoId !== null) updates.stopLossOrderId = null;
    updates.stopLossIsAlgo = newAlgoId !== null;
    if (newTriggerPrice !== undefined) {
      updates.stopLoss = newTriggerPrice.toString();
    }
  } else {
    updates.takeProfitAlgoId = newAlgoId;
    if (newAlgoId !== null) updates.takeProfitOrderId = null;
    updates.takeProfitIsAlgo = newAlgoId !== null;
    if (newTriggerPrice !== undefined) {
      updates.takeProfit = newTriggerPrice.toString();
    }
  }

  const written = await writeProtectionUpdates(executionId, updates, onlyWhileRowHolds);

  logger.trace({ executionId, field, newAlgoId, newTriggerPrice, written }, '[ExecutionManager] Updated protection order ID');
  return written;
}

export interface CloseExecutionParams {
  executionId: string;
  exitPrice: number;
  exitReason: string;
  exitSource?: string;
  exitFee?: number;
  realizedPnl?: number;
}

export async function closeExecutionWithPnL(params: CloseExecutionParams): Promise<TradeExecution | null> {
  const { executionId, exitPrice, exitReason, exitSource, exitFee = 0, realizedPnl } = params;

  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, executionId));

  if (!execution) {
    logger.warn({ executionId }, '[ExecutionManager] Execution not found for closing');
    return null;
  }

  if (execution.status === 'closed') {
    logger.warn({ executionId }, '[ExecutionManager] Execution already closed');
    return execution;
  }

  let pnl: number;
  let pnlPercent: number;

  if (realizedPnl !== undefined) {
    pnl = realizedPnl;
    const entryPrice = parseFloat(execution.entryPrice);
    const quantity = parseFloat(execution.quantity);
    const positionValue = entryPrice * quantity;
    pnlPercent = positionValue > 0 ? (pnl / positionValue) * 100 * (execution.leverage ?? 1) : 0;
  } else {
    const result = calculatePnL(
      execution.side,
      parseFloat(execution.entryPrice),
      exitPrice,
      parseFloat(execution.quantity),
      execution.leverage ?? 1,
      exitFee,
      parseFloat(execution.entryFee ?? '0'),
      parseFloat(execution.accumulatedFunding ?? '0')
    );
    pnl = result.pnl;
    pnlPercent = result.pnlPercent;
  }

  const [updated] = await db
    .update(tradeExecutions)
    .set({
      status: 'closed',
      exitPrice: exitPrice.toString(),
      exitReason,
      exitSource: exitSource ?? exitReason,
      pnl: pnl.toString(),
      pnlPercent: pnlPercent.toString(),
      exitFee: exitFee.toString(),
      fees: (parseFloat(execution.entryFee ?? '0') + exitFee).toString(),
      closedAt: new Date(),
      stopLossAlgoId: null,
      stopLossOrderId: null,
      takeProfitAlgoId: null,
      takeProfitOrderId: null,
      updatedAt: new Date(),
    })
    .where(eq(tradeExecutions.id, executionId))
    .returning();

  logger.info({
    executionId,
    symbol: execution.symbol,
    exitPrice,
    exitReason,
    pnl,
    pnlPercent,
  }, '[ExecutionManager] Closed execution with PnL');

  return updated ?? null;
}

export interface CancelAndClearParams {
  wallet: Wallet;
  execution: TradeExecution;
  field: ProtectionOrderField;
}

export async function cancelAndClearProtectionOrder(params: CancelAndClearParams): Promise<boolean> {
  const { wallet, execution, field } = params;
  const marketType = execution.marketType ?? 'FUTURES';

  const algoId = field === 'stopLoss' ? execution.stopLossAlgoId : execution.takeProfitAlgoId;
  const orderId = field === 'stopLoss' ? execution.stopLossOrderId : execution.takeProfitOrderId;

  if (!algoId && !orderId) {
    logger.trace({ executionId: execution.id, field }, '[ExecutionManager] No order to cancel');
    return true;
  }

  const cancelled = await cancelProtectionOrder({
    wallet,
    symbol: execution.symbol,
    marketType,
    algoId,
    orderId,
  });

  if (cancelled) {
    await clearProtectionOrderIds(execution.id, field);
    logger.info({ executionId: execution.id, field, algoId, orderId }, '[ExecutionManager] Cancelled and cleared protection order');
  } else {
    logger.warn({ executionId: execution.id, field, algoId, orderId }, '[ExecutionManager] Failed to cancel protection order - may already be filled or cancelled');
  }

  return cancelled;
}

export async function cancelAllExecutionOrders(wallet: Wallet, execution: TradeExecution): Promise<void> {
  const marketType = execution.marketType ?? 'FUTURES';

  const promises: Promise<boolean>[] = [];

  if (execution.stopLossAlgoId || execution.stopLossOrderId) {
    promises.push(
      cancelProtectionOrder({
        wallet,
        symbol: execution.symbol,
        marketType,
        algoId: execution.stopLossAlgoId,
        orderId: execution.stopLossOrderId,
      })
    );
  }

  if (execution.takeProfitAlgoId || execution.takeProfitOrderId) {
    promises.push(
      cancelProtectionOrder({
        wallet,
        symbol: execution.symbol,
        marketType,
        algoId: execution.takeProfitAlgoId,
        orderId: execution.takeProfitOrderId,
      })
    );
  }

  await Promise.allSettled(promises);

  await clearProtectionOrderIds(execution.id, 'both');

  logger.info({ executionId: execution.id, symbol: execution.symbol }, '[ExecutionManager] Cancelled all protection orders for execution');
}

export async function getWalletById(walletId: string): Promise<Wallet | null> {
  const [wallet] = await db
    .select()
    .from(wallets)
    .where(eq(wallets.id, walletId));
  return wallet ?? null;
}

export async function getExecutionById(executionId: string): Promise<TradeExecution | null> {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, executionId));
  return execution ?? null;
}

export function isClosingSide(executionSide: PositionSide, orderSide: 'BUY' | 'SELL'): boolean {
  return (executionSide === 'LONG' && orderSide === 'SELL') ||
         (executionSide === 'SHORT' && orderSide === 'BUY');
}

export async function syncProtectionOrderIdFromExchange(
  executionId: string,
  field: ProtectionOrderField,
  exchangeAlgoId: string,
  exchangeTriggerPrice: number,
  onlyWhileRowHolds?: LastSeenProtectionAlgoIds
): Promise<boolean> {
  const written = await updateProtectionOrderId(executionId, field, exchangeAlgoId, exchangeTriggerPrice, onlyWhileRowHolds);
  if (!written) return false;

  logger.info({
    executionId,
    field,
    exchangeAlgoId,
    exchangeTriggerPrice,
  }, '[ExecutionManager] Synced protection order ID from exchange');
  return true;
}
