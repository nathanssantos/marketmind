import type { Order, OrderStatus, OrderType, WalletCurrency } from '@marketmind/types';
import { isOrderActive, isOrderPending } from '@shared/utils';

export const TRADE_ROW_ORDER_ID = '0';

export const isOpenTrade = (order: Order): boolean =>
  order.orderId === TRADE_ROW_ORDER_ID && isOrderActive(order);

export const restsOnTheExchange = (order: Order): boolean =>
  order.orderId !== TRADE_ROW_ORDER_ID && (isOrderPending(order) || order.status === 'PARTIALLY_FILLED');

interface TradeOfRow {
  status: string | null;
  quantity: string;
  entryOrderId: string | null;
  entryOrderType: string | null;
}

export const orderStateOfTrade = (
  { status, quantity, entryOrderId, entryOrderType }: TradeOfRow,
): Pick<Order, 'orderId' | 'status' | 'executedQty' | 'type' | 'isWorking'> => {
  if (status === 'pending') {
    return {
      orderId: entryOrderId ?? TRADE_ROW_ORDER_ID,
      status: 'NEW',
      executedQty: '0',
      type: (entryOrderType ?? 'LIMIT') as OrderType,
      isWorking: true,
    };
  }
  return {
    orderId: TRADE_ROW_ORDER_ID,
    status: status === 'open' || status === 'closed' ? 'FILLED' : 'CANCELED',
    executedQty: quantity,
    type: 'MARKET',
    isWorking: status === 'open',
  };
};

export const joinEntriesWithTheirOrders = (orders: Order[], trades: Order[]): Order[] => {
  const restingTrades = new Map(trades.filter(({ orderId }) => orderId !== TRADE_ROW_ORDER_ID).map((trade) => [trade.orderId, trade]));
  const orderIds = new Set(orders.map(({ orderId }) => orderId));
  return [
    ...orders.map((order) => {
      const trade = restingTrades.get(order.orderId);
      return trade ? { ...trade, ...order, id: trade.id } : order;
    }),
    ...trades.filter(({ orderId }) => !orderIds.has(orderId)),
  ];
};

export const getStatusColor = (status: OrderStatus): string => {
  const colors: Record<OrderStatus, string> = {
    NEW: 'orange',
    PARTIALLY_FILLED: 'green',
    FILLED: 'blue',
    CANCELED: 'red',
    PENDING_CANCEL: 'orange',
    REJECTED: 'red',
    EXPIRED: 'gray',
    EXPIRED_IN_MATCH: 'gray',
    PENDING_NEW: 'orange',
  };
  return colors[status];
};

export const getStatusTranslationKey = (status: OrderStatus): string => {
  const statusMap: Record<OrderStatus, string> = {
    NEW: 'statusPending',
    PENDING_NEW: 'statusPending',
    PARTIALLY_FILLED: 'statusActive',
    FILLED: 'statusFilled',
    CANCELED: 'statusCancelled',
    PENDING_CANCEL: 'statusCancelled',
    REJECTED: 'statusCancelled',
    EXPIRED: 'statusExpired',
    EXPIRED_IN_MATCH: 'statusExpired',
  };
  return statusMap[status] || 'statusPending';
};

export const formatDate = (date: Date | number | undefined): string => {
  if (!date) return '-';
  return new Date(date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export const formatPrice = (price: number | undefined, currency: WalletCurrency): string => {
  if (price === undefined) return '-';
  return `${currency} ${price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
