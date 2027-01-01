import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { broadcastStoredExecution } from './stored-execution-broadcast';

export type ProtectionOrderField = 'stopLoss' | 'takeProfit';

export type LastSeenProtectionAlgoIds = Partial<Record<ProtectionOrderField, string>>;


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

const writeProtectionUpdates = async (
  executionId: string,
  updates: Partial<TradeExecution>,
  { stopLoss, takeProfit }: LastSeenProtectionAlgoIds = {}
): Promise<boolean> => {
  const [stored] = await db
    .update(tradeExecutions)
    .set(updates)
    .where(
      and(
        eq(tradeExecutions.id, executionId),
        stopLoss === undefined ? undefined : eq(tradeExecutions.stopLossAlgoId, stopLoss),
        takeProfit === undefined ? undefined : eq(tradeExecutions.takeProfitAlgoId, takeProfit)
      )
    )
    .returning();
  if (!stored) return false;
  broadcastStoredExecution(stored);
  return true;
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
