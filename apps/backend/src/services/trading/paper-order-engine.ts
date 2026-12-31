import type { EntryOrderType, ExchangeId, MarketType, PositionSide, ProtectionMode } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { PAPER_TRADING } from '../../constants/paper-trading';
import { db } from '../../db';
import { orders, tradeExecutions, wallets, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { formatPrice } from '../../utils/formatters';
import { generateEntityId } from '../../utils/id';
import { isPositive } from '../../utils/is-positive';
import { badRequest } from '../../utils/trpc-errors';
import { withWriteLock } from '../executions/write-op-mutex';
import { priceCache } from '../market-data/price-cache';
import { getCurrentPrice } from '../position-monitor/price-service';
import { getWebSocketService } from '../websocket';
import { applyPaperFill, findOpenExecutions, formatQuantity, isAboveZero, oppositeOf, toPositionSide, totalQuantity, type OrderSide } from './paper-fill';

type TriggerKind = 'LIMIT' | 'STOP' | 'TAKE_PROFIT';
type OrderRow = typeof orders.$inferSelect;

export interface PaperOrderRequest {
  userId: string;
  walletId: string;
  symbol: string;
  side: OrderSide;
  type: string;
  quantity: string;
  marketType: MarketType;
  exchange?: ExchangeId | null;
  price?: string;
  stopPrice?: string;
  reduceOnly?: boolean;
  setupId?: string;
  setupType?: string;
  stopLoss?: string;
  takeProfit?: string;
  protectionMode?: ProtectionMode;
  leverage?: number;
}

export interface PaperOrderResult {
  orderId: string;
  symbol: string;
  side: OrderSide;
  type: string;
  status: 'FILLED' | 'NEW';
  price: string;
  quantity: string;
  executedQty: string;
  marketType: MarketType;
}

export interface PaperOrderCancellation {
  walletId: string;
  symbol?: string;
  orderId?: string;
}

const TRIGGER_KIND_BY_ORDER_TYPE: Record<string, TriggerKind> = {
  LIMIT: 'LIMIT',
  STOP: 'STOP',
  STOP_MARKET: 'STOP',
  STOP_LOSS: 'STOP',
  STOP_LOSS_LIMIT: 'STOP',
  TAKE_PROFIT: 'TAKE_PROFIT',
  TAKE_PROFIT_MARKET: 'TAKE_PROFIT',
  TAKE_PROFIT_LIMIT: 'TAKE_PROFIT',
};

const ENTRY_ORDER_TYPE_BY_TRIGGER_KIND: Record<TriggerKind, EntryOrderType> = {
  LIMIT: 'LIMIT',
  STOP: 'STOP_MARKET',
  TAKE_PROFIT: 'TAKE_PROFIT_MARKET',
};

const DEFAULT_PROTECTION_MODE: ProtectionMode = 'OCO';

const getPaperMarketPrice = async (symbol: string, marketType: MarketType, exchange: ExchangeId | null | undefined): Promise<number> => {
  if (exchange !== 'INTERACTIVE_BROKERS') return getCurrentPrice(symbol, marketType);
  const stockPrice = priceCache.getPrice(symbol, 'SPOT');
  if (stockPrice === null) throw badRequest(`No market price for ${symbol}: Interactive Brokers Gateway is not connected`);
  return stockPrice;
};

interface IndependentProtectionRequest {
  userId: string;
  walletId: string;
  symbol: string;
  marketType: MarketType;
  exchange?: ExchangeId | null;
  positionSide: PositionSide;
  quantity: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
}

let paperOrderSequence = 0;

const generatePaperOrderId = (): string => {
  paperOrderSequence = (paperOrderSequence + 1) % PAPER_TRADING.ORDER_ID_SEQUENCE_SIZE;
  return String(Date.now() * PAPER_TRADING.ORDER_ID_SEQUENCE_SIZE + paperOrderSequence);
};

const isTriggered = (kind: TriggerKind, side: OrderSide, triggerPrice: number, marketPrice: number): boolean => {
  const fillsOnDrop = kind === 'STOP' ? side === 'SELL' : side === 'BUY';
  return fillsOnDrop ? marketPrice <= triggerPrice : marketPrice >= triggerPrice;
};

const isOnSideOf = (referencePrice: number, level: string, side: 'above' | 'below'): boolean =>
  side === 'below' ? parseFloat(level) < referencePrice : parseFloat(level) > referencePrice;

const assertProtectionSide = (
  side: PositionSide,
  referencePrice: number,
  stopLoss: string | undefined,
  takeProfit: string | undefined,
): void => {
  const isLong = side === 'LONG';
  if (stopLoss !== undefined && !isOnSideOf(referencePrice, stopLoss, isLong ? 'below' : 'above')) {
    throw badRequest(`Stop loss must be ${isLong ? 'below' : 'above'} the entry price for a ${side} position`);
  }
  if (takeProfit !== undefined && !isOnSideOf(referencePrice, takeProfit, isLong ? 'above' : 'below')) {
    throw badRequest(`Take profit must be ${isLong ? 'above' : 'below'} the entry price for a ${side} position`);
  }
};

const placeIndependentProtection = async (request: IndependentProtectionRequest): Promise<void> => {
  const closeSide: OrderSide = request.positionSide === 'LONG' ? 'SELL' : 'BUY';
  const base = {
    userId: request.userId,
    walletId: request.walletId,
    symbol: request.symbol,
    marketType: request.marketType,
    exchange: request.exchange,
    side: closeSide,
    quantity: request.quantity,
    reduceOnly: true,
  };
  if (request.stopLoss) await placePaperOrder({ ...base, type: 'STOP_MARKET', stopPrice: request.stopLoss });
  if (request.takeProfit) await placePaperOrder({ ...base, type: 'TAKE_PROFIT_MARKET', stopPrice: request.takeProfit });
};

const assertEnoughToReduce = (request: PaperOrderRequest, quantity: number, oppositeExecutions: TradeExecution[]): void => {
  const { symbol, side, marketType } = request;
  if (request.reduceOnly && oppositeExecutions.length === 0) throw badRequest('Reduce-only order rejected: no open position to reduce');
  if (marketType !== 'SPOT' || side !== 'SELL') return;

  const heldQuantity = totalQuantity(oppositeExecutions);
  if (!isAboveZero(heldQuantity)) throw badRequest('Spot wallets cannot open short positions');
  if (quantity - heldQuantity > PAPER_TRADING.QUANTITY_EPSILON) {
    throw badRequest(`Cannot sell ${request.quantity} ${symbol}: only ${formatQuantity(heldQuantity)} held`);
  }
};

interface PricedOrder {
  price: number;
  type: string;
  triggerKind?: TriggerKind;
}

const priceOrder = ({ type, side, marketType, price, stopPrice }: PaperOrderRequest, marketPrice: number): PricedOrder => {
  const requestedKind = TRIGGER_KIND_BY_ORDER_TYPE[type];
  if (!requestedKind) return { price: marketPrice, type };

  const requestedTrigger = requestedKind === 'LIMIT' ? price ?? stopPrice : stopPrice ?? price;
  const triggerPrice = requestedTrigger ? parseFloat(requestedTrigger) : 0;
  if (!isPositive(triggerPrice)) throw badRequest(`A price is required for ${type} orders`);
  if (!isTriggered(requestedKind, side, triggerPrice, marketPrice)) return { price: triggerPrice, type, triggerKind: requestedKind };
  if (requestedKind !== 'LIMIT') throw badRequest('Order would trigger immediately');
  return marketType === 'SPOT' ? { price: marketPrice, type } : { price: triggerPrice, type: 'STOP_MARKET', triggerKind: 'STOP' };
};

interface RequestedProtection {
  protectionMode?: ProtectionMode;
  stopLoss?: string;
  takeProfit?: string;
}

const protectionOf = ({ stopLoss, takeProfit, protectionMode }: PaperOrderRequest, reducesPosition: boolean): RequestedProtection => {
  if (reducesPosition || (stopLoss === undefined && takeProfit === undefined)) return {};
  return { protectionMode: protectionMode ?? DEFAULT_PROTECTION_MODE, stopLoss, takeProfit };
};

interface PlacedPaperOrder {
  request: PaperOrderRequest;
  orderId: string;
  placedAt: number;
  quantity: number;
  price: number;
  leverage: number;
  protection: RequestedProtection;
}

const attachedLevelsOf = ({ protectionMode, stopLoss, takeProfit }: RequestedProtection): Pick<RequestedProtection, 'stopLoss' | 'takeProfit'> =>
  protectionMode === 'OCO' ? { stopLoss, takeProfit } : {};

const fillAtMarket = async ({ request, orderId, quantity, price, leverage, protection }: PlacedPaperOrder): Promise<void> => {
  const { userId, walletId, symbol, side, marketType, exchange, setupId, setupType } = request;
  await applyPaperFill({
    userId,
    walletId,
    symbol,
    side,
    marketType,
    quantity,
    price,
    orderId,
    entryOrderType: 'MARKET',
    reduceOnly: request.reduceOnly ?? false,
    leverage,
    setupId,
    setupType,
    ...attachedLevelsOf(protection),
  });

  if (protection.protectionMode !== 'INDEPENDENT') return;

  await placeIndependentProtection({
    userId,
    walletId,
    symbol,
    marketType,
    positionSide: toPositionSide(side),
    quantity: request.quantity,
    stopLoss: protection.stopLoss,
    takeProfit: protection.takeProfit,
    exchange,
  });
};

const storePendingEntry = async (placed: PlacedPaperOrder, triggerKind: TriggerKind): Promise<void> => {
  const { request: { userId, walletId, symbol, side, marketType, setupId, setupType }, orderId, placedAt, quantity, leverage, protection } = placed;
  const price = placed.price.toString();
  const { stopLoss, takeProfit } = attachedLevelsOf(protection);
  const [pending] = await db
    .insert(tradeExecutions)
    .values({
      id: generateEntityId(),
      userId,
      walletId,
      symbol,
      side: toPositionSide(side),
      marketType,
      entryPrice: price,
      limitEntryPrice: price,
      quantity: formatQuantity(quantity),
      entryOrderId: orderId,
      entryOrderType: ENTRY_ORDER_TYPE_BY_TRIGGER_KIND[triggerKind],
      status: 'pending',
      leverage,
      setupId,
      setupType,
      stopLoss,
      takeProfit,
      originalStopLoss: stopLoss,
      openedAt: new Date(placedAt),
    })
    .returning();

  if (pending) getWebSocketService()?.emitPositionUpdate(walletId, pending);
};

export const placePaperOrder = async (request: PaperOrderRequest): Promise<PaperOrderResult> => {
  const { walletId, symbol, side, marketType } = request;
  const quantity = parseFloat(request.quantity);
  if (!isAboveZero(quantity)) throw badRequest('Order quantity must be positive');

  const marketPrice = await getPaperMarketPrice(symbol, marketType, request.exchange);
  if (!isPositive(marketPrice)) throw badRequest(`No market price available for ${symbol}`);

  const positionSide = toPositionSide(side);
  const oppositeExecutions = await findOpenExecutions(walletId, symbol, marketType, oppositeOf(positionSide));
  const reducesPosition = oppositeExecutions.length > 0;
  assertEnoughToReduce(request, quantity, oppositeExecutions);

  const { price, type, triggerKind } = priceOrder(request, marketPrice);
  if (!reducesPosition) assertProtectionSide(positionSide, price, request.stopLoss, request.takeProfit);

  const protection = protectionOf(request, reducesPosition);
  const orderId = generatePaperOrderId();
  const placedAt = Date.now();
  const executedQty = triggerKind ? '0' : request.quantity;
  const reduceOnly = (request.reduceOnly ?? false) || (!!triggerKind && reducesPosition);
  const result: PaperOrderResult = {
    orderId,
    symbol,
    side,
    type,
    status: triggerKind ? 'NEW' : 'FILLED',
    price: price.toString(),
    quantity: request.quantity,
    executedQty,
    marketType,
  };

  await db.insert(orders).values({
    orderId,
    userId: request.userId,
    walletId,
    symbol,
    side,
    type,
    price: result.price,
    origQty: request.quantity,
    executedQty,
    status: result.status,
    timeInForce: type.includes('LIMIT') ? 'GTC' : undefined,
    time: placedAt,
    updateTime: placedAt,
    setupId: request.setupId,
    setupType: request.setupType,
    marketType,
    reduceOnly,
    stopLossIntent: protection.stopLoss,
    takeProfitIntent: protection.takeProfit,
    protectionMode: protection.protectionMode,
  });

  const placed: PlacedPaperOrder = { request, orderId, placedAt, quantity, price, leverage: request.leverage ?? PAPER_TRADING.DEFAULT_LEVERAGE, protection };
  if (!triggerKind) await fillAtMarket(placed);
  else if (!reduceOnly) await storePendingEntry(placed, triggerKind);

  getWebSocketService()?.emitOrderCreated(walletId, { ...result, origQty: request.quantity });

  return result;
};

const settlePendingOrder = async (order: OrderRow, status: 'FILLED' | 'CANCELED' | 'EXPIRED'): Promise<void> => {
  const executedQty = status === 'FILLED' ? order.origQty : '0';
  await db
    .update(orders)
    .set({ status, executedQty, updateTime: Date.now() })
    .where(eq(orders.orderId, order.orderId));

  getWebSocketService()?.emitOrderUpdate(order.walletId, { orderId: order.orderId, symbol: order.symbol, status, executedQty });
};

interface PendingPaperOrder extends OrderRow {
  walletExchange: ExchangeId | null;
}

const readTrigger = ({ type, price, origQty }: OrderRow): { triggerKind: TriggerKind; triggerPrice: number; quantity: number } | null => {
  const triggerKind = TRIGGER_KIND_BY_ORDER_TYPE[type];
  const triggerPrice = parseFloat(price ?? '0');
  const quantity = parseFloat(origQty ?? '0');
  return triggerKind && isPositive(triggerPrice) && isAboveZero(quantity) ? { triggerKind, triggerPrice, quantity } : null;
};

const statusWhenItCannotFill = async (
  { walletId, symbol, side, reduceOnly }: OrderRow,
  marketType: MarketType,
  pendingExecution: TradeExecution | undefined,
): Promise<'CANCELED' | 'EXPIRED' | null> => {
  if (!reduceOnly) return pendingExecution ? null : 'CANCELED';
  const reducible = await findOpenExecutions(walletId, symbol, marketType, oppositeOf(toPositionSide(side)));
  return reducible.length === 0 ? 'EXPIRED' : null;
};

const placeProtectionOfTheTicket = async (order: PendingPaperOrder, marketType: MarketType, quantity: number): Promise<void> => {
  if (order.protectionMode !== 'INDEPENDENT' || (!order.stopLossIntent && !order.takeProfitIntent)) return;

  await placeIndependentProtection({
    userId: order.userId,
    walletId: order.walletId,
    symbol: order.symbol,
    marketType,
    positionSide: toPositionSide(order.side),
    quantity: order.origQty ?? formatQuantity(quantity),
    stopLoss: order.stopLossIntent,
    takeProfit: order.takeProfitIntent,
    exchange: order.walletExchange,
  });
};

const announceFilledOrder = (order: OrderRow, fillPrice: number, executionId: string): void => {
  const sideLabel = order.side === 'BUY' ? 'Buy' : 'Sell';
  getWebSocketService()?.emitTradeNotification(order.walletId, {
    type: 'LIMIT_FILLED',
    title: 'Order Filled',
    body: `${sideLabel} ${order.symbol} @ ${formatPrice(fillPrice)}`,
    urgency: 'normal',
    data: {
      executionId,
      symbol: order.symbol,
      side: toPositionSide(order.side),
      entryPrice: fillPrice.toString(),
    },
  });
};

const processPendingPaperOrder = async (orderId: string): Promise<void> => {
  const [pendingRow] = await db
    .select({ order: orders, walletExchange: wallets.exchange })
    .from(orders)
    .innerJoin(wallets, eq(orders.walletId, wallets.id))
    .where(and(eq(orders.orderId, orderId), eq(orders.status, 'NEW')))
    .limit(1);
  if (!pendingRow) return;
  const order: PendingPaperOrder = { ...pendingRow.order, walletExchange: pendingRow.walletExchange as ExchangeId | null };

  const marketType: MarketType = order.marketType === 'SPOT' ? 'SPOT' : 'FUTURES';
  const trigger = readTrigger(order);
  if (!trigger) {
    await settlePendingOrder(order, 'CANCELED');
    return;
  }

  const { triggerKind, triggerPrice, quantity } = trigger;
  const marketPrice = await getPaperMarketPrice(order.symbol, marketType, order.walletExchange);
  if (!isTriggered(triggerKind, order.side, triggerPrice, marketPrice)) return;

  const reduceOnly = order.reduceOnly ?? false;
  const [pendingExecution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.entryOrderId, order.orderId), eq(tradeExecutions.status, 'pending')))
    .limit(1);

  const statusWithoutFill = await statusWhenItCannotFill(order, marketType, pendingExecution);
  if (statusWithoutFill) {
    await settlePendingOrder(order, statusWithoutFill);
    return;
  }

  const fillPrice = triggerKind === 'LIMIT' ? triggerPrice : marketPrice;

  await applyPaperFill({
    userId: order.userId,
    walletId: order.walletId,
    symbol: order.symbol,
    side: order.side,
    marketType,
    quantity,
    price: fillPrice,
    orderId: order.orderId,
    entryOrderType: ENTRY_ORDER_TYPE_BY_TRIGGER_KIND[triggerKind],
    reduceOnly,
    leverage: pendingExecution?.leverage ?? PAPER_TRADING.DEFAULT_LEVERAGE,
    setupId: order.setupId,
    setupType: order.setupType,
    stopLoss: pendingExecution?.stopLoss,
    takeProfit: pendingExecution?.takeProfit,
    pendingExecutionId: pendingExecution?.id,
  });

  await settlePendingOrder(order, 'FILLED');
  if (!reduceOnly) await placeProtectionOfTheTicket(order, marketType, quantity);
  announceFilledOrder(order, fillPrice, pendingExecution?.id ?? order.orderId);
};

export const checkPaperPendingOrders = async (): Promise<void> => {
  const pendingOrders = await db
    .select({ orderId: orders.orderId, walletId: orders.walletId, symbol: orders.symbol })
    .from(orders)
    .innerJoin(wallets, eq(orders.walletId, wallets.id))
    .where(and(eq(orders.status, 'NEW'), eq(wallets.walletType, 'paper')));

  for (const pendingOrder of pendingOrders) {
    try {
      await withWriteLock(pendingOrder.walletId, pendingOrder.symbol, () => processPendingPaperOrder(pendingOrder.orderId));
    } catch (error) {
      logger.error({ orderId: pendingOrder.orderId, symbol: pendingOrder.symbol, error: serializeError(error) }, 'Failed to process pending paper order');
    }
  }
};

export const cancelPaperOrders = async (cancellation: PaperOrderCancellation): Promise<OrderRow[]> => {
  const cancelledOrders = await db
    .update(orders)
    .set({ status: 'CANCELED', updateTime: Date.now() })
    .where(
      and(
        eq(orders.walletId, cancellation.walletId),
        eq(orders.status, 'NEW'),
        ...(cancellation.symbol ? [eq(orders.symbol, cancellation.symbol)] : []),
        ...(cancellation.orderId ? [eq(orders.orderId, cancellation.orderId)] : []),
      ),
    )
    .returning();

  if (cancelledOrders.length === 0) return cancelledOrders;

  const cancelledExecutions = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', closedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.walletId, cancellation.walletId),
        eq(tradeExecutions.status, 'pending'),
        inArray(tradeExecutions.entryOrderId, cancelledOrders.map((order) => order.orderId)),
      ),
    )
    .returning();

  const wsService = getWebSocketService();
  if (wsService) {
    for (const order of cancelledOrders) wsService.emitOrderCancelled(cancellation.walletId, order.orderId);
    for (const execution of cancelledExecutions) {
      wsService.emitOrderUpdate(cancellation.walletId, { id: execution.id, status: 'cancelled' });
      wsService.emitPositionUpdate(cancellation.walletId, execution);
    }
  }

  return cancelledOrders;
};
