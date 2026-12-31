import type { MarketType } from '@marketmind/types';

import type { Wallet } from '../db/schema';
import { createBinanceClient, createBinanceFuturesClient } from './binance/binance-client';
import { isOrderNotFound } from './binance/binance-errors';
import { textOrNothing, toNewSpotOrderParams, toSpotOrder, toSubmittedSpotOrder } from './binance/binance-spot-order-shapes';
import { cancelRegularFuturesOrder } from './binance/binance-futures-orders';
import { ORDER_LOOKUP_LIMIT_MS, ORDER_REQUEST_LIMIT_MS, withinTimeLimit } from './binance/bounded-exchange-call';
import { getSpotClient } from '../exchange';
import type { SpotOrderParams } from '../exchange/spot-client';
import { generateFuturesClientOrderId, submitRecoveringUnknownOutcome } from './trading/submit-outcome-recovery';

interface OrderParams {
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  quantity: number;
  price?: number;
  stopPrice?: number;
  timeInForce?: 'GTC' | 'IOC' | 'FOK';
  reduceOnly?: boolean;
}

export interface OrderResult {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  status: string;
  price?: string;
  avgPrice?: string;
  origQty?: string;
  executedQty?: string;
  timeInForce?: string;
  time?: number;
  updateTime?: number;
  reduceOnly?: boolean;
}

export interface CancelOrderResult {
  orderId: string;
  symbol: string;
  status: string;
  avgPrice?: string;
  origQty?: string;
  executedQty?: string;
}

export interface MarketClient {
  readonly marketType: MarketType;
  createOrder(params: OrderParams): Promise<OrderResult>;
  cancelOrder(symbol: string, orderId: string): Promise<CancelOrderResult>;
  getAllOrders(symbol: string, limit?: number): Promise<OrderResult[]>;
}

const averageSpotPrice = (order: { executedQty?: string | number; cummulativeQuoteQty?: string | number }): string | undefined => {
  const average = Number(order.cummulativeQuoteQty) / Number(order.executedQty);
  return Number.isFinite(average) && average > 0 ? average.toString() : undefined;
};

class SpotClient implements MarketClient {
  readonly marketType: MarketType = 'SPOT';
  private client: ReturnType<typeof createBinanceClient>;

  constructor(wallet: Wallet) {
    this.client = createBinanceClient(wallet);
  }

  async createOrder(params: OrderParams): Promise<OrderResult> {
    const order = await this.client.submitNewOrder(toNewSpotOrderParams(params));
    return toSubmittedSpotOrder(order, params);
  }

  async cancelOrder(symbol: string, orderId: string): Promise<CancelOrderResult> {
    const canceledOrder = await this.client.cancelOrder({ symbol, orderId: Number(orderId) });
    return {
      orderId: String(canceledOrder.orderId),
      symbol: canceledOrder.symbol,
      status: 'CANCELED',
      avgPrice: averageSpotPrice(canceledOrder),
      origQty: textOrNothing(canceledOrder.origQty),
      executedQty: textOrNothing(canceledOrder.executedQty),
    };
  }

  async getAllOrders(symbol: string, limit = 100): Promise<OrderResult[]> {
    const orders = await this.client.getAllOrders({ symbol, limit });
    return orders.map((order) => ({ ...toSpotOrder(order), avgPrice: averageSpotPrice(order) }));
  }
}

type BinanceFuturesClient = ReturnType<typeof createBinanceFuturesClient>;
type SubmittedFuturesOrder =
  | Awaited<ReturnType<BinanceFuturesClient['submitNewOrder']>>
  | Awaited<ReturnType<BinanceFuturesClient['getOrder']>>;

interface FuturesOrderAsSent extends Pick<OrderResult, 'symbol' | 'side' | 'type' | 'status' | 'timeInForce' | 'updateTime' | 'reduceOnly'> {
  orderId: string | number;
  price?: string | number;
  origQty?: string | number;
  executedQty?: string | number;
}

const toFuturesResult = (order: FuturesOrderAsSent): OrderResult => ({
  orderId: String(order.orderId),
  symbol: order.symbol,
  side: order.side,
  type: order.type,
  status: order.status,
  price: textOrNothing(order.price),
  origQty: textOrNothing(order.origQty),
  executedQty: textOrNothing(order.executedQty),
  timeInForce: order.timeInForce,
  updateTime: order.updateTime,
  reduceOnly: order.reduceOnly,
});

class FuturesClient implements MarketClient {
  readonly marketType: MarketType = 'FUTURES';
  private client: ReturnType<typeof createBinanceFuturesClient>;

  constructor(wallet: Wallet) {
    this.client = createBinanceFuturesClient(wallet);
  }

  private async findOrderByClientOrderId(symbol: string, clientOrderId: string): Promise<SubmittedFuturesOrder | null> {
    try {
      return await withinTimeLimit(this.client.getOrder({ symbol, origClientOrderId: clientOrderId }), ORDER_LOOKUP_LIMIT_MS);
    } catch (error) {
      if (isOrderNotFound(error)) return null;
      throw error;
    }
  }

  async createOrder(params: OrderParams): Promise<OrderResult> {
    const clientOrderId = generateFuturesClientOrderId();
    const orderParams: Parameters<typeof this.client.submitNewOrder>[0] = {
      symbol: params.symbol,
      side: params.side,
      type: params.type as 'LIMIT' | 'MARKET' | 'STOP_MARKET' | 'TAKE_PROFIT_MARKET',
      quantity: params.quantity,
      newOrderRespType: 'RESULT',
      newClientOrderId: clientOrderId,
    };
    if (params.price !== undefined) orderParams.price = params.price;
    if (params.stopPrice !== undefined) orderParams.stopPrice = params.stopPrice;
    if (params.timeInForce) orderParams.timeInForce = params.timeInForce;
    if (params.reduceOnly === true) orderParams.reduceOnly = 'true';
    const order = await submitRecoveringUnknownOutcome<SubmittedFuturesOrder>({
      clientOrderId,
      submit: () => withinTimeLimit(this.client.submitNewOrder(orderParams), ORDER_REQUEST_LIMIT_MS),
      findSubmitted: () => this.findOrderByClientOrderId(params.symbol, clientOrderId),
    });

    return { ...toFuturesResult(order), avgPrice: textOrNothing(order.avgPrice), time: order.updateTime };
  }

  async cancelOrder(symbol: string, orderId: string): Promise<CancelOrderResult> {
    await cancelRegularFuturesOrder(this.client, symbol, orderId);
    return { orderId, symbol, status: 'CANCELED' };
  }

  async getAllOrders(symbol: string, limit = 100): Promise<OrderResult[]> {
    const orders = await this.client.getAllOrders({ symbol, limit });
    return orders.map((order) => ({ ...toFuturesResult(order), time: order.time }));
  }
}

const STOCK_ORDER_TYPES: Record<string, SpotOrderParams['type']> = {
  MARKET: 'MARKET',
  LIMIT: 'LIMIT',
  STOP_MARKET: 'STOP_LOSS',
  STOP_LOSS: 'STOP_LOSS',
  STOP_LOSS_LIMIT: 'STOP_LOSS_LIMIT',
  TAKE_PROFIT_MARKET: 'TAKE_PROFIT',
  TAKE_PROFIT: 'TAKE_PROFIT',
  TAKE_PROFIT_LIMIT: 'TAKE_PROFIT_LIMIT',
};

class StockClient implements MarketClient {
  readonly marketType: MarketType = 'SPOT';
  private client: ReturnType<typeof getSpotClient>;

  constructor(wallet: Wallet) {
    this.client = getSpotClient(wallet);
  }

  async createOrder(params: OrderParams): Promise<OrderResult> {
    const type = STOCK_ORDER_TYPES[params.type];
    if (!type) throw new Error(`Order type ${params.type} is not supported for stocks`);
    const order = await this.client.submitOrder({
      symbol: params.symbol,
      side: params.side,
      type,
      quantity: params.quantity,
      price: params.price,
      stopPrice: params.stopPrice,
      timeInForce: params.timeInForce,
    });
    return { ...order, reduceOnly: false };
  }

  async cancelOrder(symbol: string, orderId: string): Promise<CancelOrderResult> {
    return this.client.cancelOrder(symbol, orderId);
  }

  async getAllOrders(symbol: string, limit = 100): Promise<OrderResult[]> {
    return this.client.getAllOrders(symbol, limit);
  }
}

export const createMarketClient = (wallet: Wallet, marketType: MarketType): MarketClient => {
  if (wallet.exchange === 'INTERACTIVE_BROKERS') {
    if (marketType === 'FUTURES') throw new Error('Interactive Brokers wallets trade stocks only');
    return new StockClient(wallet);
  }
  return marketType === 'FUTURES'
    ? new FuturesClient(wallet)
    : new SpotClient(wallet);
};
