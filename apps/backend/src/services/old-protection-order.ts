import { logger } from './logger';
import { PROTECTION_RETRY_DELAYS_MS, scheduleProtectionRetry } from './protection-retry';
import type { ProtectionLeg } from './trading/entry-protection';
import {
  buildOldProtectionOrderNotCancelledToast,
  buildOldProtectionOrderStillOpenToast,
  buildOrderLeftAfterCloseToast,
  buildOrderNotCancelledAfterCloseToast,
} from './user-stream/emit-position-toast';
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

export interface OrderLeftAfterClose {
  walletId: string;
  symbol: string;
  leg: ProtectionLeg | null;
  orderId: string;
  price: string | null;
  cancel: () => Promise<string | null>;
}

interface CancelRetries {
  symbol: string;
  orderId: string;
  cancel: () => Promise<string | null>;
  onRetryFailed?: (attempt: number) => void;
  onGivenUp: (retriesDone: number, reason: string) => void;
  onEnd?: () => void;
}

const FIRST_RETRY = 1;
const followedUpAfterClose = new Set<string>();

const cancelLater = (retries: CancelRetries, retriesDone: number): boolean =>
  scheduleProtectionRetry(retriesDone, () => void cancelAgain(retries, retriesDone + 1)) !== null;

const cancelAgain = async (retries: CancelRetries, attempt: number): Promise<void> => {
  const { symbol, orderId } = retries;
  const reasonItStays = await retries.cancel();
  if (reasonItStays === null) {
    logger.info({ symbol, orderId, attempt }, '[ProtectionOrders] Old protection order gone after a retry');
    retries.onEnd?.();
    return;
  }

  if (cancelLater(retries, attempt)) {
    retries.onRetryFailed?.(attempt);
    return;
  }
  logger.error({ symbol, orderId, retriesDone: attempt, reason: reasonItStays }, '[ProtectionOrders] CRITICAL: Old protection order still on the exchange after the last retry');
  retries.onGivenUp(attempt, reasonItStays);
  retries.onEnd?.();
};

export const followUpOldProtectionOrder = (order: OldProtectionOrder): void => {
  const { walletId, symbol, orderId, cancel } = order;
  getWebSocketService()?.emitNotification(walletId, buildOldProtectionOrderStillOpenToast({ ...order, attempts: PROTECTION_RETRY_DELAYS_MS.length }));
  cancelLater({
    symbol,
    orderId,
    cancel,
    onGivenUp: (attempts, reason) => getWebSocketService()?.emitNotification(walletId, buildOldProtectionOrderNotCancelledToast({ ...order, attempts, reason })),
  }, 0);
};

export const followUpOrderLeftAfterClose = (order: OrderLeftAfterClose): void => {
  const { walletId, symbol, orderId, cancel } = order;
  const key = `${walletId}:${orderId}`;
  if (followedUpAfterClose.has(key)) return;
  followedUpAfterClose.add(key);
  cancelLater({
    symbol,
    orderId,
    cancel,
    onRetryFailed: (attempt) => {
      if (attempt === FIRST_RETRY) getWebSocketService()?.emitNotification(walletId, buildOrderLeftAfterCloseToast(order));
    },
    onGivenUp: (attempts, reason) => getWebSocketService()?.emitNotification(walletId, buildOrderNotCancelledAfterCloseToast({ ...order, attempts, reason })),
    onEnd: () => followedUpAfterClose.delete(key),
  }, 0);
};
