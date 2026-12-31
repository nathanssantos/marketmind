import type { MainClient, OrderListResponse } from 'binance';
import type {
  CancelOrderResult,
  IExchangeSpotClient,
  OcoOrderParams,
  OcoOrderResult,
  SpotAccountInfo,
  SpotOrderParams,
  SpotOrderResult,
  SpotTradeFees,
} from '../spot-client';
import type { ExchangeCredentials, ExchangeId } from '../types';
import { createBinanceSpotClientFromCredentials } from '../../services/binance/binance-client';
import { toNewSpotOrderParams, toSpotOrder, toSubmittedSpotOrder } from '../../services/binance/binance-spot-order-shapes';
import { guardBinanceCall } from '../../services/binance/binance-api-cache';

export class BinanceSpotExchangeClient implements IExchangeSpotClient {
  readonly exchangeId: ExchangeId = 'BINANCE';
  private client: MainClient;

  constructor(credentials: ExchangeCredentials) {
    this.client = createBinanceSpotClientFromCredentials(credentials);
  }

  async submitOrder(params: SpotOrderParams): Promise<SpotOrderResult> {
    const order = await guardBinanceCall(() => this.client.submitNewOrder(toNewSpotOrderParams(params)));
    return toSubmittedSpotOrder(order, params);
  }

  async cancelOrder(symbol: string, orderId: string): Promise<CancelOrderResult> {
    const canceledOrder = await guardBinanceCall(() => this.client.cancelOrder({ symbol, orderId: Number(orderId) }));
    return {
      orderId: String(canceledOrder.orderId),
      symbol: canceledOrder.symbol,
      status: 'CANCELED',
    };
  }

  async getOpenOrders(symbol?: string): Promise<SpotOrderResult[]> {
    const orders = symbol
      ? await guardBinanceCall(() => this.client.getOpenOrders({ symbol }))
      : await guardBinanceCall(() => this.client.getOpenOrders());
    return orders.map(toSpotOrder);
  }

  async getAllOrders(symbol: string, limit = 100): Promise<SpotOrderResult[]> {
    const orders = await guardBinanceCall(() => this.client.getAllOrders({ symbol, limit }));
    return orders.map(toSpotOrder);
  }

  async submitOcoOrder(params: OcoOrderParams): Promise<OcoOrderResult> {
    const result = await guardBinanceCall((): Promise<OrderListResponse> => this.client.submitNewOCO({
      symbol: params.symbol,
      side: params.side,
      quantity: params.quantity,
      price: params.price,
      stopPrice: params.stopPrice,
      stopLimitPrice: params.stopLimitPrice,
      stopLimitTimeInForce: params.stopLimitTimeInForce,
    }));
    return {
      orderListId: String(result.orderListId),
      contingencyType: result.contingencyType,
      listStatusType: result.listStatusType,
      listOrderStatus: result.listOrderStatus,
      symbol: result.symbol,
      orders: result.orders.map((o) => ({
        symbol: o.symbol,
        orderId: String(o.orderId),
        clientOrderId: o.clientOrderId,
      })),
    };
  }

  async getAccountInfo(): Promise<SpotAccountInfo> {
    const account = await guardBinanceCall(() => this.client.getAccountInformation());
    return {
      makerCommission: account.makerCommission,
      takerCommission: account.takerCommission,
      canTrade: account.canTrade,
      balances: account.balances.map((b) => ({
        asset: b.asset,
        free: String(b.free),
        locked: String(b.locked),
      })),
    };
  }

  async getTradeFees(symbol?: string): Promise<SpotTradeFees[]> {
    const params = symbol ? { symbol } : undefined;
    const fees = await guardBinanceCall(() => this.client.getTradeFee(params));
    return fees.map((f) => ({
      symbol: f.symbol,
      makerCommission: parseFloat(String(f.makerCommission)),
      takerCommission: parseFloat(String(f.takerCommission)),
    }));
  }
}
