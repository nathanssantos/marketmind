import type { FuturesOrder } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { ALGO_ORDER_DEFAULTS } from '../../constants/algo-orders';
import type { DatabaseType } from '../../db/client';
import { orders, tradeExecutions, type NewOrder, type NewTradeExecution, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import type { FuturesAlgoOrder } from '../../exchange';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import {
  createBinanceFuturesClient,
  getConfiguredLeverage,
  setLeverage,
  setMarginType,
  submitFuturesAlgoOrder,
  submitFuturesOrder,
} from '../../services/binance/binance-futures-client';
import { findOpenExecutionId, listOpenExecutions } from '../../services/executions/open-executions';
import { refuseEntryPassedByAClose } from '../../services/trading/entry-behind-close';
import { keepEntryInDoubt } from '../../services/trading/entry-in-doubt';
import { orderStepsOf, type OrderSteps } from '../../services/trading/order-steps';
import { oppositeOf, toPositionSide } from '../../services/trading/paper-fill';
import { syncLiveWalletSnapshot, type WalletSnapshot } from '../../services/wallets/wallet-snapshot';
import { getWebSocketService } from '../../services/websocket';
import { firstRowOf } from '../../utils/first-row';
import { formatPriceForBinance, formatQuantityForBinance } from '../../utils/formatters';
import { generateEntityId } from '../../utils/id';
import { badRequest } from '../../utils/trpc-errors';
import type { FuturesOrderToPlace } from './futures-order-input';
import { protectMarketOrder } from './protect-market-order';

export interface FuturesOrderRequest {
  db: DatabaseType;
  userId: string;
  wallet: Wallet;
  turn: number;
  order: FuturesOrderToPlace;
}

export interface PlacedFuturesOrder {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  status: string;
  price: string;
  quantity: string;
  executedQty: string;
  walletId?: string;
  openExecutions: TradeExecution[];
  walletSnapshot?: WalletSnapshot | null;
}

interface LiveFuturesOrder extends FuturesOrderRequest {
  client: USDMClient;
  steps: OrderSteps;
  leverage: number;
}

type ConditionalType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';

interface ConditionalFuturesOrder extends LiveFuturesOrder {
  order: FuturesOrderToPlace & { type: ConditionalType };
}

type StoredAnswer = Pick<NewOrder,
  'orderId' | 'symbol' | 'side' | 'type' | 'price' | 'origQty' | 'executedQty' | 'status' | 'timeInForce' | 'time' | 'updateTime' | 'reduceOnly'>;

type WaitingEntry = Pick<NewTradeExecution, 'entryPrice' | 'limitEntryPrice' | 'quantity' | 'entryOrderId' | 'entryOrderType'>;

const isConditional = (live: LiveFuturesOrder): live is ConditionalFuturesOrder =>
  live.order.type === 'STOP_MARKET' || live.order.type === 'TAKE_PROFIT_MARKET';

const storeOrder = async ({ db, userId, order }: LiveFuturesOrder, answer: StoredAnswer): Promise<Order> =>
  firstRowOf(await db.insert(orders).values({
    ...answer,
    userId,
    walletId: order.walletId,
    setupId: order.setupId,
    setupType: order.setupType,
    marketType: 'FUTURES',
    stopLossIntent: order.stopLoss,
    takeProfitIntent: order.takeProfit,
  }).returning());

const findOppositeId = ({ db, order: { walletId, symbol, side } }: LiveFuturesOrder): Promise<string | undefined> =>
  findOpenExecutionId(db, { walletId, symbol, side: oppositeOf(toPositionSide(side)), marketType: 'FUTURES' });

const storeWaitingEntry = async ({ db, userId, order, leverage }: LiveFuturesOrder, entry: WaitingEntry): Promise<void> => {
  await db.insert(tradeExecutions).values({
    ...entry,
    id: generateEntityId(),
    userId,
    walletId: order.walletId,
    symbol: order.symbol,
    side: toPositionSide(order.side),
    stopLoss: order.stopLoss,
    takeProfit: order.takeProfit,
    status: 'pending',
    openedAt: new Date(),
    marketType: 'FUTURES',
    leverage,
  });
};

const bookConditionalEntry = async (live: ConditionalFuturesOrder, algoOrder: FuturesAlgoOrder, price: string): Promise<void> => {
  const { order } = live;
  const { algoId } = algoOrder;
  const existingOpposite = await findOppositeId(live);
  if (existingOpposite) {
    logger.info(
      { symbol: order.symbol, algoId, existingOpposite },
      '[createOrder] Skipped pending execution — reduce order against existing opposite position',
    );
    return;
  }

  await storeWaitingEntry(live, {
    entryPrice: price,
    limitEntryPrice: price,
    quantity: algoOrder.quantity || order.quantity,
    entryOrderId: algoId,
    entryOrderType: order.type,
  });
  logger.info({ symbol: order.symbol, algoId }, '[createOrder] Created pending tradeExecution for manual STOP_MARKET/TP_MARKET order');
};

const placeConditional = async (live: ConditionalFuturesOrder): Promise<PlacedFuturesOrder> => {
  const { db, userId, wallet, client, steps, order } = live;
  if (!order.stopPrice) throw badRequest('stopPrice is required for STOP_MARKET / TAKE_PROFIT_MARKET orders');

  const triggerPrice = formatPriceForBinance(parseFloat(order.stopPrice), steps.tickSize);
  const algoOrder = await submitFuturesAlgoOrder(client, {
    symbol: order.symbol,
    side: order.side,
    type: order.type,
    triggerPrice,
    quantity: formatQuantityForBinance(parseFloat(order.quantity), steps.stepSize),
    workingType: ALGO_ORDER_DEFAULTS.workingType,
    priceProtect: ALGO_ORDER_DEFAULTS.priceProtect,
    ...(order.reduceOnly && { reduceOnly: true }),
  }).catch(async (error: unknown) => {
    if (!order.reduceOnly) await keepEntryInDoubt(error, { ...order, wallet, price: triggerPrice });
    throw error;
  });

  const { algoId, symbol, side, type, quantity } = algoOrder;
  const price = algoOrder.triggerPrice ?? triggerPrice;
  await storeOrder(live, {
    orderId: algoId,
    symbol,
    side,
    type,
    price,
    origQty: quantity,
    executedQty: '0',
    status: 'NEW',
    time: algoOrder.createTime,
    updateTime: algoOrder.updateTime,
    reduceOnly: order.reduceOnly ?? false,
  });
  if (!order.reduceOnly) await bookConditionalEntry(live, algoOrder, price);

  const openExecutions = await listOpenExecutions(db, { walletId: order.walletId, userId });
  return { orderId: algoId, symbol, side, type, status: 'NEW', price, quantity, executedQty: '0', openExecutions };
};

const submitRegular = ({ client, wallet, steps, order }: LiveFuturesOrder): Promise<FuturesOrder> =>
  submitFuturesOrder(client, {
    symbol: order.symbol,
    side: order.side,
    type: order.type,
    quantity: formatQuantityForBinance(parseFloat(order.quantity), steps.stepSize),
    price: order.price ? formatPriceForBinance(parseFloat(order.price), steps.tickSize) : undefined,
    stopPrice: order.stopPrice ? formatPriceForBinance(parseFloat(order.stopPrice), steps.tickSize) : undefined,
    reduceOnly: order.reduceOnly,
    timeInForce: order.type === 'LIMIT' ? 'GTC' : undefined,
  }).catch(async (error: unknown) => {
    if (!order.reduceOnly) await keepEntryInDoubt(error, { ...order, wallet });
    throw error;
  });

const bookWaitingEntry = async (live: LiveFuturesOrder, { orderId }: FuturesOrder): Promise<void> => {
  const { order } = live;
  const existingOpposite = await findOppositeId(live);
  if (order.reduceOnly ?? existingOpposite !== undefined) {
    logger.info({ symbol: order.symbol, orderId, existingOpposite }, '[createOrder] Skipped pending execution — reduce order against existing position');
    return;
  }

  await storeWaitingEntry(live, {
    entryOrderId: orderId,
    entryPrice: order.price ?? '0',
    limitEntryPrice: order.price,
    quantity: order.quantity,
    entryOrderType: 'LIMIT',
  });
  logger.info({ symbol: order.symbol, orderId }, '[createOrder] Created pending tradeExecution for manual LIMIT order');
};

const placeRegular = async (live: LiveFuturesOrder): Promise<PlacedFuturesOrder> => {
  const { db, userId, wallet, client, order, leverage } = live;
  const opensAProtectedTrade = order.type === 'MARKET' && Boolean(order.stopLoss ?? order.takeProfit) && await findOppositeId(live) === undefined;
  const placed = await submitRegular(live);
  const { orderId, symbol, side, type, status, price, origQty, executedQty } = placed;
  const stored = await storeOrder(live, {
    orderId,
    symbol,
    side,
    type,
    price,
    origQty,
    executedQty,
    status,
    timeInForce: placed.timeInForce,
    time: placed.time,
    updateTime: placed.updateTime,
    reduceOnly: placed.reduceOnly,
  });

  if (order.type !== 'MARKET' && status === 'NEW') await bookWaitingEntry(live, placed);
  if (opensAProtectedTrade) await protectMarketOrder({ db, userId, wallet, order, placed, leverage });

  const answer = { orderId, symbol, side, type, status, price, quantity: origQty, executedQty };
  getWebSocketService()?.emitOrderCreated(order.walletId, stored);

  const walletSnapshot = await syncLiveWalletSnapshot({ db }, wallet, client);
  return { ...answer, openExecutions: await listOpenExecutions(db, { walletId: order.walletId, userId }), walletSnapshot };
};

export const createFuturesOrder = async (request: FuturesOrderRequest): Promise<PlacedFuturesOrder> => {
  const { wallet, turn, order } = request;
  const { walletId, symbol } = order;
  const client = createBinanceFuturesClient(wallet);

  if (order.leverage) await setLeverage(client, symbol, order.leverage);
  await setMarginType(client, symbol, 'CROSSED');
  const leverage = await getConfiguredLeverage(client, symbol);
  const symbolFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');

  if (!order.reduceOnly) refuseEntryPassedByAClose({ walletId, symbol, turn });

  const live: LiveFuturesOrder = { ...request, client, leverage, steps: orderStepsOf(symbolFilters.get(symbol)) };
  return isConditional(live) ? placeConditional(live) : placeRegular(live);
};

