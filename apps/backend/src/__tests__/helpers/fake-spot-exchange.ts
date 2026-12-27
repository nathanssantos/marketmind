import type { IExchangeSpotClient, SpotOrderParams, SpotOrderResult } from '../../exchange';

const FIRST_ORDER_ID = 5_000_000_001;
const ORDER_TIMESTAMP = 1_700_000_000_000;
const INSUFFICIENT_BALANCE = 'Account has insufficient balance for requested action.';

export type FakeSpotClient = Pick<IExchangeSpotClient, 'submitOrder' | 'cancelOrder'>;

export interface FakeSpotOrder extends SpotOrderResult {
  quantity: number;
  stopPrice?: number;
}

export interface FakeSpotExchange {
  client: FakeSpotClient;
  holdBaseAsset: (quantity: number) => void;
  placeOrder: (params: SpotOrderParams) => FakeSpotOrder;
  openOrders: (type: SpotOrderParams['type']) => FakeSpotOrder[];
  reset: () => void;
}

export const createFakeSpotExchange = (): FakeSpotExchange => {
  let nextOrderId = FIRST_ORDER_ID;
  let heldBaseAsset = 0;
  let restingOrders: FakeSpotOrder[] = [];

  const lockedBaseAsset = (): number =>
    restingOrders.filter((order) => order.side === 'SELL').reduce((locked, order) => locked + order.quantity, 0);

  const placeOrder = (params: SpotOrderParams): FakeSpotOrder => {
    if (params.side === 'SELL' && heldBaseAsset - lockedBaseAsset() < params.quantity) throw new Error(INSUFFICIENT_BALANCE);
    const order: FakeSpotOrder = {
      orderId: String(nextOrderId),
      symbol: params.symbol,
      side: params.side,
      type: params.type,
      status: 'NEW',
      quantity: params.quantity,
      stopPrice: params.stopPrice,
      time: ORDER_TIMESTAMP,
      updateTime: ORDER_TIMESTAMP,
    };
    nextOrderId += 1;
    restingOrders = [...restingOrders, order];
    return order;
  };

  const client: FakeSpotClient = {
    submitOrder: async (params) => placeOrder(params),
    cancelOrder: async (symbol, orderId) => {
      restingOrders = restingOrders.filter((order) => order.orderId !== orderId);
      return { orderId, symbol, status: 'CANCELED' };
    },
  };

  return {
    client,
    holdBaseAsset: (quantity) => {
      heldBaseAsset = quantity;
    },
    placeOrder,
    openOrders: (type) => restingOrders.filter((order) => order.type === type),
    reset: () => {
      heldBaseAsset = 0;
      restingOrders = [];
    },
  };
};
