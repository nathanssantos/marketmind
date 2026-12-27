import { and, eq } from 'drizzle-orm';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '../../constants';
import { db } from '../../db';
import { orders, tradeExecutions } from '../../db/schema';
import { placeEntryProtection, type EntryProtectionResult, type ProtectionLevels } from '../trading/entry-protection';
import { logger } from '../logger';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';

type OpenedExecution = typeof tradeExecutions.$inferSelect;
type EntryOrderProtection = Pick<typeof orders.$inferSelect, 'protectionMode' | 'stopLossIntent' | 'takeProfitIntent'>;

export interface OpenedEntryProtectionRequest {
  ctx: UserStreamContext;
  walletId: string;
  executionId: string;
  entryOrderId: string;
  attachedProtectionScheduled: boolean;
}

const NO_LEVELS: ProtectionLevels = { stopLoss: null, takeProfit: null };

const attachedLevelsToPlace = (execution: OpenedExecution, attachedProtectionScheduled: boolean): ProtectionLevels => {
  if (attachedProtectionScheduled) return NO_LEVELS;
  const hasStopLossOrder = !!(execution.stopLossAlgoId ?? execution.stopLossOrderId);
  const hasTakeProfitOrder = !!(execution.takeProfitAlgoId ?? execution.takeProfitOrderId);
  return {
    stopLoss: hasStopLossOrder ? null : execution.stopLoss,
    takeProfit: hasTakeProfitOrder ? null : execution.takeProfit,
  };
};

const independentLevelsToPlace = (entryOrder: EntryOrderProtection | undefined): ProtectionLevels => {
  if (entryOrder?.protectionMode !== 'INDEPENDENT') return NO_LEVELS;
  return { stopLoss: entryOrder.stopLossIntent, takeProfit: entryOrder.takeProfitIntent };
};

const hasLevels = (levels: ProtectionLevels): boolean => !!levels.stopLoss || !!levels.takeProfit;

const orderIdsPlacedBy = (attached: EntryProtectionResult): Partial<OpenedExecution> => ({
  ...(attached.stopLossAlgoId ?? attached.stopLossOrderId
    ? { stopLossAlgoId: attached.stopLossAlgoId, stopLossOrderId: attached.stopLossOrderId, stopLossIsAlgo: attached.stopLossIsAlgo }
    : {}),
  ...(attached.takeProfitAlgoId ?? attached.takeProfitOrderId
    ? { takeProfitAlgoId: attached.takeProfitAlgoId, takeProfitOrderId: attached.takeProfitOrderId, takeProfitIsAlgo: attached.takeProfitIsAlgo }
    : {}),
});

export const placeProtectionOfOpenedEntry = async (request: OpenedEntryProtectionRequest): Promise<void> => {
  const { ctx, walletId, executionId, entryOrderId, attachedProtectionScheduled } = request;

  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
    .limit(1);
  if (!execution) return;

  const [entryOrder] = await db
    .select({ protectionMode: orders.protectionMode, stopLossIntent: orders.stopLossIntent, takeProfitIntent: orders.takeProfitIntent })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, entryOrderId)))
    .limit(1);

  const attachedLevels = attachedLevelsToPlace(execution, attachedProtectionScheduled);
  const independentLevels = independentLevelsToPlace(entryOrder);
  if (!hasLevels(attachedLevels) && !hasLevels(independentLevels)) return;

  const wallet = await ctx.getCachedWallet(walletId);
  if (!wallet) {
    logger.error({ walletId, executionId }, '[FuturesUserStream] Entry opened but its wallet could not be loaded, protection not placed');
    return;
  }

  const position = {
    wallet,
    userId: execution.userId,
    symbol: execution.symbol,
    side: execution.side,
    quantity: parseFloat(execution.quantity),
    marketType: 'FUTURES' as const,
  };

  const attached = await placeEntryProtection({ ...position, ...attachedLevels, protectionMode: 'OCO' });
  const independent = await placeEntryProtection({ ...position, ...independentLevels, protectionMode: 'INDEPENDENT' });

  const placedOrderIds = orderIdsPlacedBy(attached);
  if (Object.keys(placedOrderIds).length > 0) {
    await db
      .update(tradeExecutions)
      .set({ ...placedOrderIds, updatedAt: new Date() })
      .where(eq(tradeExecutions.id, executionId));
  }

  const wsService = getWebSocketService();
  for (const protectionFailure of [...attached.errors, ...independent.errors]) {
    wsService?.emitRiskAlert(walletId, {
      type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
      level: RISK_ALERT_LEVELS.CRITICAL,
      positionId: executionId,
      symbol: execution.symbol,
      message: protectionFailure,
      timestamp: Date.now(),
    });
  }
};
