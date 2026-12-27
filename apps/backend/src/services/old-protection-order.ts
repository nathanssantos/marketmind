import { eq } from 'drizzle-orm';
import { db } from '../db';
import { tradeExecutions } from '../db/schema';
import { serializeError } from '../utils/errors';
import { logger } from './logger';
import { PROTECTION_RETRY_DELAYS_MS, scheduleProtectionRetry } from './protection-retry';
import type { ProtectionLeg } from './trading/entry-protection';
import { buildOldProtectionOrderNotCancelledToast, buildOldProtectionOrderStillOpenToast } from './user-stream/emit-position-toast';
import { getWebSocketService } from './websocket';

const STATUSES_WITH_A_LIVE_POSITION: ReadonlySet<string | null> = new Set(['open', 'pending']);

export interface OldProtectionOrder {
  walletId: string;
  symbol: string;
  leg: ProtectionLeg;
  orderId: string;
  triggerPrice?: string | null;
  executionId?: string;
  cancel: () => Promise<string | null>;
}

const isExecutionOver = async ({ executionId }: OldProtectionOrder): Promise<boolean> => {
  if (!executionId) return false;
  try {
    const [execution] = await db
      .select({ status: tradeExecutions.status })
      .from(tradeExecutions)
      .where(eq(tradeExecutions.id, executionId))
      .limit(1);
    return !!execution && !STATUSES_WITH_A_LIVE_POSITION.has(execution.status);
  } catch (error) {
    logger.warn({ executionId, error: serializeError(error) }, '[ProtectionOrders] Could not read the execution before cancelling its old order again');
    return false;
  }
};

const announceLastRefusal = (order: OldProtectionOrder, retriesDone: number, reason: string): void => {
  const { walletId, symbol, leg, orderId, executionId } = order;
  logger.error({ walletId, symbol, leg, orderId, executionId, retriesDone, reason }, '[ProtectionOrders] CRITICAL: Old protection order still on the exchange after the last retry');
  getWebSocketService()?.emitNotification(walletId, buildOldProtectionOrderNotCancelledToast({ ...order, attempts: retriesDone, reason }));
};

const cancelLater = (order: OldProtectionOrder, retriesDone: number): boolean =>
  scheduleProtectionRetry(retriesDone, () => void cancelAgain(order, retriesDone + 1)) !== null;

const cancelAgain = async (order: OldProtectionOrder, attempt: number): Promise<void> => {
  if (await isExecutionOver(order)) return;

  const reasonItStays = await order.cancel();
  if (reasonItStays === null) {
    logger.info({ symbol: order.symbol, orderId: order.orderId, attempt }, '[ProtectionOrders] Old protection order gone after a retry');
    return;
  }

  if (!cancelLater(order, attempt)) announceLastRefusal(order, attempt, reasonItStays);
};

export const followUpOldProtectionOrder = (order: OldProtectionOrder): void => {
  getWebSocketService()?.emitNotification(order.walletId, buildOldProtectionOrderStillOpenToast({ ...order, attempts: PROTECTION_RETRY_DELAYS_MS.length }));
  cancelLater(order, 0);
};
