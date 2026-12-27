import { logger } from './logger';
import { PROTECTION_RETRY_DELAYS_MS, scheduleProtectionRetry } from './protection-retry';
import type { ProtectionLeg } from './trading/entry-protection';
import { buildOldProtectionOrderNotCancelledToast, buildOldProtectionOrderStillOpenToast } from './user-stream/emit-position-toast';
import { getWebSocketService } from './websocket';

export interface OldProtectionOrder {
  walletId: string;
  symbol: string;
  leg: ProtectionLeg;
  orderId: string;
  triggerPrice?: string | null;
  executionId?: string;
  cancel: () => Promise<string | null>;
}

const announceLastRefusal = (order: OldProtectionOrder, retriesDone: number, reason: string): void => {
  const { walletId, symbol, leg, orderId, executionId } = order;
  logger.error({ walletId, symbol, leg, orderId, executionId, retriesDone, reason }, '[ProtectionOrders] CRITICAL: Old protection order still on the exchange after the last retry');
  getWebSocketService()?.emitNotification(walletId, buildOldProtectionOrderNotCancelledToast({ ...order, attempts: retriesDone, reason }));
};

const cancelLater = (order: OldProtectionOrder, retriesDone: number): boolean =>
  scheduleProtectionRetry(retriesDone, () => void cancelAgain(order, retriesDone + 1)) !== null;

const cancelAgain = async (order: OldProtectionOrder, attempt: number): Promise<void> => {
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
