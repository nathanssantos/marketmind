import type { Order } from '@marketmind/types';
import { parsePrice, parseQty } from './priceUtils';

export const getOrderId = (order: Order): string =>
  order.id ?? order.clientOrderId;

export const getOrderPrice = (order: Order): number =>
  order.entryPrice ?? parsePrice(order.price);

export const getOrderQuantity = (order: Order): number =>
  order.quantity ?? parseQty(order.origQty);

export const isOrderLong = (order: Order): boolean =>
  order.orderDirection === 'long' || order.side === 'BUY';

export const isOrderPending = (order: Order): boolean =>
  order.status === 'NEW' || order.status === 'PENDING_NEW';

export const isOrderActive = (order: Order): boolean =>
  !order.closedAt && (order.status === 'FILLED' || order.status === 'PARTIALLY_FILLED');
