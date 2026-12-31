import type { NoticeTranslation, PositionSide } from '@marketmind/types';
import { and, eq, gte, or, type SQL } from 'drizzle-orm';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '../../constants';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { markProtectionReported } from '../order-sync/order-sync-vanished-protection';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { getWebSocketService } from '../websocket';

export const REFUSED_LEG_RECHECK_MS = 5000;
const RECENT_CLOSE_MS = 60_000;

const PROTECTION_NAMES: Record<ProtectionOrderField, string> = {
  stopLoss: 'stop loss',
  takeProfit: 'take profit',
};

interface RefusedLeg {
  walletId: string;
  execution: TradeExecution;
  field: ProtectionOrderField;
  orderId: string;
  reason?: string;
}

const refusalsWaitingForRecheck = new Map<string, RefusedLeg>();

export const findOpenTradeHoldingOrder = async ({ walletId, symbol, orderId }: {
  walletId: string;
  symbol: string;
  orderId: string;
}): Promise<{ execution: TradeExecution; field: ProtectionOrderField } | null> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES'),
        or(
          eq(tradeExecutions.stopLossOrderId, orderId),
          eq(tradeExecutions.stopLossAlgoId, orderId),
          eq(tradeExecutions.takeProfitOrderId, orderId),
          eq(tradeExecutions.takeProfitAlgoId, orderId)
        )
      )
    )
    .limit(1);
  if (!execution) return null;
  const isStop = execution.stopLossOrderId === orderId || execution.stopLossAlgoId === orderId;
  return { execution, field: isStop ? 'stopLoss' : 'takeProfit' };
};

export const hasTradeJustClosed = async (walletId: string, symbol: string): Promise<boolean> => {
  const [closed] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'closed'),
        gte(tradeExecutions.closedAt, new Date(Date.now() - RECENT_CLOSE_MS))
      )
    )
    .limit(1);
  return Boolean(closed);
};

const translateRefusedLeg = ({ execution: { symbol, side }, field, reason }: RefusedLeg): NoticeTranslation => {
  const isStop = field === 'stopLoss';
  return reason
    ? { key: isStop ? 'stopRejected' : 'targetRejected', params: { symbol, side, reason } }
    : { key: isStop ? 'stopRejectedWithoutReason' : 'targetRejectedWithoutReason', params: { symbol, side } };
};

const isLegStillMissing = async ({ execution, field, orderId }: RefusedLeg): Promise<boolean> => {
  const [current] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id)).limit(1);
  if (current?.status !== 'open') return false;
  const heldOrderIds = field === 'stopLoss'
    ? [current.stopLossAlgoId, current.stopLossOrderId]
    : [current.takeProfitAlgoId, current.takeProfitOrderId];
  return heldOrderIds.every((held) => !held || held === orderId);
};

const isHeldBy = (field: ProtectionOrderField, orderId: string): SQL | undefined =>
  field === 'stopLoss'
    ? or(eq(tradeExecutions.stopLossAlgoId, orderId), eq(tradeExecutions.stopLossOrderId, orderId))
    : or(eq(tradeExecutions.takeProfitAlgoId, orderId), eq(tradeExecutions.takeProfitOrderId, orderId));

export const clearLegHeldBy = async ({ execution: { id, symbol }, field, orderId }: Pick<RefusedLeg, 'execution' | 'field' | 'orderId'>): Promise<boolean> => {
  const [cleared] = await db
    .update(tradeExecutions)
    .set({
      ...(field === 'stopLoss'
        ? { stopLoss: null, stopLossAlgoId: null, stopLossOrderId: null }
        : { takeProfit: null, takeProfitAlgoId: null, takeProfitOrderId: null }),
      updatedAt: new Date(),
    })
    .where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.status, 'open'), isHeldBy(field, orderId)))
    .returning();
  if (!cleared) return false;
  binancePriceStreamService.invalidateExecutionCache(symbol);
  broadcastStoredExecution(cleared);
  return true;
};

const clearRefusedLeg = async (refusal: RefusedLeg): Promise<void> => {
  const { execution: { id, symbol }, field, orderId } = refusal;
  try {
    if (!(await clearLegHeldBy(refusal))) return;
    logger.warn({ executionId: id, symbol, orderId, field }, '[FuturesUserStream] Refused protection order removed from the trade');
  } catch (error) {
    logger.error({ executionId: id, symbol, orderId, field, error: serializeError(error) }, '[FuturesUserStream] Could not remove a refused protection order from the trade');
  }
};

const announceIfStillMissing = async (refusal: RefusedLeg): Promise<void> => {
  const { walletId, execution, field, orderId, reason } = refusal;
  const { id, symbol, side } = execution;
  try {
    if (!(await isLegStillMissing(refusal))) {
      logger.info({ executionId: id, symbol, orderId, field }, '[FuturesUserStream] Refused protection order needs no notice — trade closed or protected again');
      return;
    }
  } catch (error) {
    logger.error({ executionId: id, symbol, orderId, error: serializeError(error) }, '[FuturesUserStream] Could not recheck the trade of a refused protection order — sending the notice');
  }

  const message = `${symbol} ${side}: the exchange refused the ${PROTECTION_NAMES[field]} order. The position no longer has it. Set it again.`;
  getWebSocketService()?.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.CRITICAL,
    positionId: id,
    symbol,
    message: reason ? `${message} Reason: ${reason}` : message,
    translation: translateRefusedLeg(refusal),
    data: { orderId, side },
    timestamp: Date.now(),
  });
};

const settleRefusedLeg = async (refusal: RefusedLeg): Promise<void> => {
  await clearRefusedLeg(refusal);
  await announceIfStillMissing(refusal);
};

export const announceRefusedLeg = (refusal: RefusedLeg): void => {
  markProtectionReported(refusal);
  const cause = `${refusal.execution.id}:${refusal.field}`;
  const waiting = refusalsWaitingForRecheck.get(cause);
  refusalsWaitingForRecheck.set(cause, { ...refusal, reason: refusal.reason ?? waiting?.reason });
  if (waiting) return;

  setTimeout(() => {
    const settled = refusalsWaitingForRecheck.get(cause);
    refusalsWaitingForRecheck.delete(cause);
    if (settled) void settleRefusedLeg(settled);
  }, REFUSED_LEG_RECHECK_MS);
};

export const announceRefusedConditionalOrder = ({ walletId, symbol, orderId, reason }: {
  walletId: string;
  symbol: string;
  orderId: string;
  reason: string;
}): void => {
  getWebSocketService()?.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.WARNING,
    symbol,
    message: `${symbol}: the exchange refused the conditional order ${orderId}. Reason: ${reason}`,
    translation: { key: 'conditionalOrderRejected', params: { symbol, orderId, reason } },
    data: { orderId, reason },
    timestamp: Date.now(),
  });
};

export const announceEntryNotFilled = ({ walletId, symbol, side, orderId, outcome }: {
  walletId: string;
  symbol: string;
  side: PositionSide;
  orderId: string;
  outcome: 'REJECTED' | 'EXPIRED';
}): void => {
  const isRejected = outcome === 'REJECTED';
  getWebSocketService()?.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.WARNING,
    symbol,
    message: isRejected
      ? `${symbol} ${side}: the exchange refused the entry order. No position was opened by it.`
      : `${symbol} ${side}: the entry order expired before it was filled.`,
    translation: { key: isRejected ? 'entryRejected' : 'entryExpired', params: { symbol, side } },
    data: { orderId, side },
    timestamp: Date.now(),
  });
};
