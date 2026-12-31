import type { MarketType, Order, OrderStatus, OrderType, PositionSide, TimeInForce, WalletCurrency } from '@marketmind/types';
import { isOrderActive, isOrderPending } from '@marketmind/utils';
import { isEntryFeeInQuoteAsset } from './entryFeeInQuoteAsset';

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

interface StoredOrder {
  symbol: string;
  orderId: string;
  walletId: string;
  side: Order['side'];
  price: string | null;
  origQty: string | null;
  executedQty: string | null;
  status: string | null;
  timeInForce: string | null;
  type: string | null;
  time: number | null;
  updateTime: number | null;
  createdAt: string | Date;
  marketType: MarketType | null;
}

interface StoredTrade extends TradeOfRow {
  id: string;
  walletId: string;
  symbol: string;
  side: PositionSide;
  entryPrice: string;
  exitPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  pnl: string | null;
  pnlPercent: string | null;
  fees: string | null;
  entryFee: string | null;
  exitFee: string | null;
  commissionAsset: string | null;
  accumulatedFunding: string | null;
  openedAt: string | Date;
  createdAt: string | Date;
  closedAt: string | Date | null;
  setupType: string | null;
  marketType: MarketType | null;
}

const parseOptional = (value: string | null): number | undefined => (value ? parseFloat(value) : undefined);

const orderOfExchange = (stored: StoredOrder): Order => ({
  symbol: stored.symbol,
  orderId: stored.orderId,
  orderListId: '0',
  clientOrderId: '',
  price: stored.price ?? '0',
  origQty: stored.origQty ?? '0',
  executedQty: stored.executedQty ?? '0',
  cummulativeQuoteQty: '0',
  status: (stored.status ?? 'NEW') as OrderStatus,
  timeInForce: (stored.timeInForce ?? 'GTC') as TimeInForce,
  type: (stored.type ?? 'LIMIT') as OrderType,
  side: stored.side,
  time: stored.time ?? Date.now(),
  updateTime: stored.updateTime ?? Date.now(),
  isWorking: stored.status === 'NEW' || stored.status === 'PARTIALLY_FILLED',
  origQuoteOrderQty: '0',
  id: stored.orderId,
  walletId: stored.walletId,
  orderDirection: stored.side === 'BUY' ? 'long' : 'short',
  entryPrice: parseFloat(stored.price ?? '0'),
  quantity: parseFloat(stored.origQty ?? '0'),
  createdAt: new Date(stored.createdAt),
  marketType: stored.marketType ?? 'FUTURES',
});

const orderOfTrade = (trade: StoredTrade): Order => ({
  symbol: trade.symbol,
  ...orderStateOfTrade(trade),
  orderListId: '0',
  clientOrderId: trade.id,
  price: trade.entryPrice,
  origQty: trade.quantity,
  cummulativeQuoteQty: '0',
  timeInForce: 'GTC',
  side: trade.side === 'LONG' ? 'BUY' : 'SELL',
  time: new Date(trade.openedAt).getTime(),
  updateTime: new Date(trade.openedAt).getTime(),
  origQuoteOrderQty: '0',
  id: trade.id,
  walletId: trade.walletId,
  orderDirection: trade.side === 'LONG' ? 'long' : 'short',
  entryPrice: parseFloat(trade.entryPrice),
  quantity: parseFloat(trade.quantity),
  createdAt: new Date(trade.createdAt),
  stopLoss: parseOptional(trade.stopLoss),
  takeProfit: parseOptional(trade.takeProfit),
  pnl: trade.pnl ?? undefined,
  pnlPercent: trade.pnlPercent ?? undefined,
  exitPrice: parseOptional(trade.exitPrice),
  entryFee: isEntryFeeInQuoteAsset(trade) ? (trade.entryFee ?? undefined) : undefined,
  exitFee: trade.exitFee ?? undefined,
  totalFees: trade.fees ?? undefined,
  accumulatedFunding: trade.accumulatedFunding ?? undefined,
  closedAt: trade.closedAt ? new Date(trade.closedAt) : undefined,
  setupType: trade.setupType ?? undefined,
  marketType: trade.marketType ?? 'FUTURES',
  isAutoTrade: !!trade.setupType,
});

export const listOrders = (orders: StoredOrder[], trades: StoredTrade[]): Order[] =>
  joinEntriesWithTheirOrders(orders.map(orderOfExchange), trades.map(orderOfTrade));

export const isClosedTrade = (order: Order): boolean => order.status === 'FILLED' && order.closedAt !== undefined;

export const filledAtOf = (order: Order): number | undefined =>
  order.status === 'FILLED' || order.status === 'PARTIALLY_FILLED' ? order.updateTime : undefined;

export interface ResultOfTrade {
  gross: number;
  fees: number;
  funding: number;
  net: number;
}

export const resultOfTrade = ({ pnl, totalFees, accumulatedFunding }: Order): ResultOfTrade | null => {
  if (pnl === undefined) return null;
  const net = parseFloat(pnl);
  const fees = parseFloat(totalFees ?? '0');
  const funding = parseFloat(accumulatedFunding ?? '0');
  return { gross: net + fees - funding, fees: -fees, funding, net };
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

const AMOUNT_FORMAT = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
const QUANTITY_DECIMALS = 8;

export const formatQuantity = (quantity: number): string =>
  quantity.toLocaleString(undefined, { maximumFractionDigits: QUANTITY_DECIMALS });

export const formatSignedAmount = (value: number): string =>
  `${value > 0 ? '+' : ''}${value.toLocaleString(undefined, AMOUNT_FORMAT)}`;

export const formatResult = ({ pnl, pnlPercent }: Order): string => {
  const amount = formatSignedAmount(parseFloat(pnl ?? '0'));
  return pnlPercent === undefined ? amount : `${amount} (${formatSignedAmount(parseFloat(pnlPercent))}%)`;
};

export const formatPrice = (price: number | undefined, currency: WalletCurrency): string => {
  if (price === undefined) return '-';
  return `${currency} ${price.toLocaleString(undefined, AMOUNT_FORMAT)}`;
};
