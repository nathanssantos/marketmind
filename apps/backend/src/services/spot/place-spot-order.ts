import type { ProtectionMode } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { badRequest, conflict } from '../../utils/trpc-errors';
import { ENDED_ORDER_STATUSES } from '../trading/ended-order-statuses';
import { SubmitOutcomeUnreadError } from '../trading/submit-outcome-recovery';
import { findOpenSpotTrade } from './apply-spot-fills';
import { confirmSpotOrdersInTurn, inSpotTurn } from './confirm-spot-orders';
import { settleAcceptedSpotOrderInTurn } from './settle-spot-order';
import { readSpotSymbolRules, sendSpotOrder, type SpotOrderRequest, type SpotOrderType, type SpotSide, type SpotSymbolRules } from './spot-order-request';
import { followWithProtection } from './spot-order-turn';
import { cancelAndSettle, releaseSpotProtectionInTurn } from './cancel-spot-orders';
import { checkUnconfirmedOrderSoon, TRADE_CLOSED_MEANWHILE } from './spot-protection';
import {
  listWorkingSpotOrders,
  quantityLeftOf,
  readOpenSpotTrade,
  SPOT_ORDER_IN_DOUBT,
  storeSentSpotOrder,
  storeWaitingSpotEntry,
  type SpotMarket,
} from './spot-trade-row';

const FULL_PERCENT = 100;

export interface SpotTicket {
  wallet: Wallet;
  symbol: string;
  side: SpotSide;
  type: string;
  quantity: string;
  price?: string;
  stopPrice?: string;
  stopLoss?: string;
  takeProfit?: string;
  protectionMode?: ProtectionMode;
  setupId?: string;
  setupType?: string;
}

const TYPE_SENT: Record<string, SpotOrderType> = {
  MARKET: 'MARKET',
  LIMIT: 'LIMIT',
  STOP_LOSS: 'STOP_LOSS',
  STOP_MARKET: 'STOP_LOSS',
  STOP_LOSS_LIMIT: 'STOP_LOSS_LIMIT',
  TAKE_PROFIT: 'TAKE_PROFIT',
  TAKE_PROFIT_MARKET: 'TAKE_PROFIT',
  TAKE_PROFIT_LIMIT: 'TAKE_PROFIT_LIMIT',
};


const NOTHING_TO_SELL = 'There is no open position of this symbol to sell. Coins bought outside the app are not sold here.';
const COINS_HELD_BY_PROTECTION = 'The stop and the target hold these coins on Binance. Move the target to the price you want, or remove both before you place this order.';

export const refuseBelowTheMinimum = ({ symbol, quantity, price }: { symbol: string; quantity: number; price: number }, { minNotional }: SpotSymbolRules): void => {
  const notional = quantity * price;
  if (notional >= minNotional) return;
  throw badRequest(`Order notional ($${notional.toFixed(2)}) is below the minimum of $${minNotional} for ${symbol}. Increase your position size % or deposit more funds.`);
};

const requestOf = (ticket: SpotTicket, rules: SpotSymbolRules): SpotOrderRequest => {
  const { quantityAsSent, priceAsSent } = rules;
  const { symbol, side } = ticket;
  const type = TYPE_SENT[ticket.type];
  if (!type) throw badRequest(`Order type ${ticket.type} is not available on spot`);
  const needsPrice = type.includes('LIMIT');
  const needsTrigger = type.startsWith('STOP_LOSS') || type.startsWith('TAKE_PROFIT');
  const trigger = ticket.stopPrice ?? (needsPrice ? undefined : ticket.price);
  if (needsPrice && !ticket.price) throw badRequest('A limit order needs a price');
  if (needsTrigger && !trigger) throw badRequest('A conditional order needs a trigger price');

  const quantity = quantityAsSent(Number(ticket.quantity));
  const price = needsPrice ? priceAsSent(Number(ticket.price)) : undefined;
  const stopPrice = needsTrigger ? priceAsSent(Number(trigger)) : undefined;
  if (Number(quantity) <= 0) throw badRequest(`The quantity is below the minimum size of ${symbol}`);
  if (type !== 'MARKET') refuseBelowTheMinimum({ symbol, quantity: Number(quantity), price: Number(price ?? stopPrice ?? 0) }, rules);
  return { symbol, side, type, quantity, price, stopPrice };
};

const keepInDoubt = async (error: unknown, ticket: SpotTicket, request: SpotOrderRequest, columns: Partial<Order>): Promise<never> => {
  if (error instanceof SubmitOutcomeUnreadError) {
    await storeSentSpotOrder(ticket.wallet, { ...request, orderId: error.clientOrderId, status: 'NEW', time: Date.now() }, { ...columns, status: SPOT_ORDER_IN_DOUBT });
    checkUnconfirmedOrderSoon(ticket);
  }
  throw error;
};

const send = async (ticket: SpotTicket, request: SpotOrderRequest, columns: Partial<Order> = {}): Promise<{ orderId: string; status: string }> => {
  const { wallet, setupId, setupType } = ticket;
  const allColumns = { ...columns, setupId, setupType };
  const sent = await sendSpotOrder(wallet, request).catch((error: unknown) => keepInDoubt(error, ticket, request, allColumns));
  await storeSentSpotOrder(wallet, sent, allColumns);
  return sent;
};

export const readSpotOrderRow = async (orderId: string): Promise<Order> => {
  const [stored] = await db.select().from(orders).where(eq(orders.orderId, orderId)).limit(1);
  if (!stored) throw new Error(`Order ${orderId} was not stored`);
  return stored;
};

const buyInTurn = async (ticket: SpotTicket, rules: SpotSymbolRules): Promise<Order> => {
  const { wallet, symbol, stopLoss, takeProfit, protectionMode } = ticket;
  const request = requestOf(ticket, rules);
  const { orderId, status } = await send(ticket, request, {
    stopLossIntent: stopLoss ? rules.priceAsSent(Number(stopLoss)) : null,
    takeProfitIntent: takeProfit ? rules.priceAsSent(Number(takeProfit)) : null,
    protectionMode: stopLoss || takeProfit ? protectionMode : null,
  });
  if (request.type !== 'MARKET') await storeWaitingSpotEntry(await readSpotOrderRow(orderId));
  if (status !== 'NEW' || request.type === 'MARKET') {
    await settleAcceptedSpotOrderInTurn({ wallet, symbol, orderId });
    await followWithProtection({ wallet, symbol });
  }
  return readSpotOrderRow(orderId);
};

export interface WaitingSpotOrder {
  wallet: Wallet;
  resting: Order;
  price: string;
  quantity: number;
  stopLoss: string | null;
  takeProfit: string | null;
}

export const placeWaitingSpotOrder = async ({ wallet, resting, price, quantity, stopLoss, takeProfit }: WaitingSpotOrder, rules: SpotSymbolRules): Promise<Order> => {
  const { symbol, type, setupId, setupType, protectionMode } = resting;
  const ticket: SpotTicket = { wallet, symbol, side: 'BUY', type, quantity: quantity.toString(), price, stopPrice: price, setupId: setupId ?? undefined, setupType: setupType ?? undefined };
  const { orderId } = await send(ticket, requestOf(ticket, rules), { stopLossIntent: stopLoss, takeProfitIntent: takeProfit, protectionMode });
  return readSpotOrderRow(orderId);
};

const quantityPromised = async (market: SpotMarket, trade: TradeExecution): Promise<number> =>
  (await listWorkingSpotOrders(market))
    .filter(({ side, orderId }) => side === 'SELL' && orderId !== trade.stopLossOrderId && orderId !== trade.takeProfitOrderId)
    .reduce((total, order) => total + quantityLeftOf(order), 0);

const sellAtMarketInTurn = async (ticket: SpotTicket, trade: TradeExecution, rules: SpotSymbolRules): Promise<Order> => {
  const { wallet, symbol } = ticket;
  const released = await releaseSpotProtectionInTurn(wallet, trade);
  if (!released) throw conflict(TRADE_CLOSED_MEANWHILE);
  try {
    const quantity = Math.min(Number(ticket.quantity), parseFloat(released.quantity));
    const { orderId } = await send(ticket, requestOf({ ...ticket, type: 'MARKET', quantity: quantity.toString() }, rules));
    await settleAcceptedSpotOrderInTurn({ wallet, symbol, orderId });
    return await readSpotOrderRow(orderId);
  } finally {
    await followWithProtection({ wallet, symbol });
  }
};

const sellInTurn = async (ticket: SpotTicket, rules: SpotSymbolRules): Promise<Order> => {
  const { wallet, symbol } = ticket;
  const trade = await findOpenSpotTrade(db, { walletId: wallet.id, symbol });
  if (!trade) throw badRequest(NOTHING_TO_SELL);
  const available = roundToDecimals(parseFloat(trade.quantity) - await quantityPromised({ wallet, symbol }, trade));
  if (Number(rules.quantityAsSent(Number(ticket.quantity))) > available) {
    throw badRequest(`Only ${rules.quantityAsSent(available)} of this position can be sold. The rest is not in the position or is held by another sell order.`);
  }
  if (ticket.type === 'MARKET') return sellAtMarketInTurn(ticket, trade, rules);
  if (trade.stopLossOrderId ?? trade.takeProfitOrderId) throw badRequest(COINS_HELD_BY_PROTECTION);

  const { orderId, status } = await send(ticket, requestOf(ticket, rules));
  if (status !== 'NEW') await settleAcceptedSpotOrderInTurn({ wallet, symbol, orderId });
  return readSpotOrderRow(orderId);
};

export const quantityHeldAt = async (wallet: Wallet, symbol: string, percent: number): Promise<string> => {
  const trade = await findOpenSpotTrade(db, { walletId: wallet.id, symbol });
  if (!trade) throw badRequest(NOTHING_TO_SELL);
  return roundToDecimals(parseFloat(trade.quantity) * (percent / FULL_PERCENT)).toString();
};

export const placeSpotOrder = async (ticket: SpotTicket): Promise<Order> => {
  const rules = await readSpotSymbolRules(ticket.symbol);
  return inSpotTurn(ticket, () => (ticket.side === 'BUY' ? buyInTurn(ticket, rules) : sellInTurn(ticket, rules)));
};

export const closeSpotTradeInTurn = async (wallet: Wallet, trade: TradeExecution): Promise<TradeExecution> => {
  const { id, symbol } = trade;
  const market = { wallet, symbol };
  const rules = await readSpotSymbolRules(symbol);
  await confirmSpotOrdersInTurn(market);
  for (const order of await listWorkingSpotOrders(market)) {
    const isResting = order.side === 'SELL' && order.orderId !== trade.stopLossOrderId && order.orderId !== trade.takeProfitOrderId;
    if (isResting) await cancelAndSettle(market, order.orderId);
  }
  const current = await readOpenSpotTrade(id);
  const released = current && (await releaseSpotProtectionInTurn(wallet, current));
  if (released) {
    const ticket: SpotTicket = { wallet, symbol, side: 'SELL', type: 'MARKET', quantity: released.quantity };
    const order = await sellAtMarketInTurn(ticket, released, rules);
    if (!ENDED_ORDER_STATUSES.has(order.status)) throw conflict('Binance has not reported the whole sale yet. The position updates by itself in a moment.');
  }
  const [closed] = await db.select().from(tradeExecutions).where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.walletId, wallet.id))).limit(1);
  if (!closed) throw new Error(`Trade ${id} is gone`);
  return closed;
};
