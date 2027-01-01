import { TIME_MS } from '@marketmind/types';
import { rememberWithinLimit } from '../../utils/remember-within-limit';

const ORDERS_REMEMBERED = 1_000;
const CANCEL_OF_EVERY_ORDER_MEMORY_MS = 2 * TIME_MS.MINUTE;

const cancelledOrderIds = new Set<string>();
const everyOrderCancelledAt = new Map<string, number>();

export const rememberCancelByTheApp = (orderId: string): void =>
  rememberWithinLimit({ remembered: cancelledOrderIds, value: orderId, limit: ORDERS_REMEMBERED });

export const forgetCancelByTheApp = (orderId: string): void => {
  cancelledOrderIds.delete(orderId);
};

export const rememberCancelOfEveryOrder = (symbol: string): void => {
  everyOrderCancelledAt.set(symbol, Date.now());
};

export const wasCancelledByTheApp = ({ symbol, orderId }: { symbol: string; orderId: string }): boolean =>
  cancelledOrderIds.has(orderId) || Date.now() - (everyOrderCancelledAt.get(symbol) ?? 0) < CANCEL_OF_EVERY_ORDER_MEMORY_MS;

export const __resetAppCancelledOrdersForTests = (): void => {
  cancelledOrderIds.clear();
  everyOrderCancelledAt.clear();
};
