import type { FuturesAlgoOrder, FuturesAlgoOrderParams, IExchangeFuturesClient } from '../../exchange';

const FIRST_ALGO_ID = 7_000_000_001;
const FIRST_REGULAR_ORDER_ID = 3_000_000_001;
const ORDER_TIMESTAMP = 1_700_000_000_000;

export type FakeFuturesClient = Pick<IExchangeFuturesClient, 'submitAlgoOrder' | 'cancelAlgoOrder' | 'getOpenAlgoOrders' | 'cancelOrder'>;

export interface FakeFuturesExchange {
  client: FakeFuturesClient;
  placeAlgoOrder: (params: FuturesAlgoOrderParams) => FuturesAlgoOrder;
  placeRegularOrder: () => string;
  openRegularOrderIds: () => string[];
  openAlgoOrders: (type: FuturesAlgoOrderParams['type']) => FuturesAlgoOrder[];
  openCountAfterEachRequest: (type: FuturesAlgoOrderParams['type']) => number[];
  rejectNewOrders: (error: Error) => void;
  rejectCancels: (error: Error) => void;
  reset: () => void;
}

export const createFakeFuturesExchange = (): FakeFuturesExchange => {
  let nextAlgoId = FIRST_ALGO_ID;
  let nextRegularOrderId = FIRST_REGULAR_ORDER_ID;
  let openOrders: FuturesAlgoOrder[] = [];
  let openRegularOrderIds: string[] = [];
  let openOrdersAfterEachRequest: FuturesAlgoOrder[][] = [];
  let newOrderRejection: Error | null = null;
  let cancelRejection: Error | null = null;

  const placeAlgoOrder = (params: FuturesAlgoOrderParams): FuturesAlgoOrder => {
    const order: FuturesAlgoOrder = {
      algoId: String(nextAlgoId),
      clientAlgoId: `fake-${nextAlgoId}`,
      symbol: params.symbol,
      side: params.side,
      positionSide: params.positionSide ?? 'BOTH',
      type: params.type,
      quantity: params.quantity ?? '0',
      triggerPrice: params.triggerPrice,
      algoStatus: 'NEW',
      reduceOnly: params.reduceOnly ?? false,
      closePosition: params.closePosition ?? false,
      createTime: ORDER_TIMESTAMP,
      updateTime: ORDER_TIMESTAMP,
    };
    nextAlgoId += 1;
    openOrders = [...openOrders, order];
    return order;
  };

  const placeRegularOrder = (): string => {
    const orderId = String(nextRegularOrderId);
    nextRegularOrderId += 1;
    openRegularOrderIds = [...openRegularOrderIds, orderId];
    return orderId;
  };

  const recordRequest = (): void => {
    openOrdersAfterEachRequest = [...openOrdersAfterEachRequest, openOrders];
  };

  const client: FakeFuturesClient = {
    submitAlgoOrder: async (params) => {
      if (newOrderRejection) {
        recordRequest();
        throw newOrderRejection;
      }
      const order = placeAlgoOrder(params);
      recordRequest();
      return order;
    },
    cancelAlgoOrder: async (algoId) => {
      if (cancelRejection) {
        recordRequest();
        throw cancelRejection;
      }
      openOrders = openOrders.filter((order) => order.algoId !== algoId);
      recordRequest();
    },
    getOpenAlgoOrders: async (symbol) => openOrders.filter((order) => !symbol || order.symbol === symbol),
    cancelOrder: async (_symbol, orderId) => {
      if (cancelRejection) throw cancelRejection;
      openRegularOrderIds = openRegularOrderIds.filter((openOrderId) => openOrderId !== orderId);
    },
  };

  return {
    client,
    placeAlgoOrder,
    placeRegularOrder,
    openRegularOrderIds: () => openRegularOrderIds,
    openAlgoOrders: (type) => openOrders.filter((order) => order.type === type),
    openCountAfterEachRequest: (type) =>
      openOrdersAfterEachRequest.map((orders) => orders.filter((order) => order.type === type).length),
    rejectNewOrders: (error) => {
      newOrderRejection = error;
    },
    rejectCancels: (error) => {
      cancelRejection = error;
    },
    reset: () => {
      openOrders = [];
      openRegularOrderIds = [];
      openOrdersAfterEachRequest = [];
      newOrderRejection = null;
      cancelRejection = null;
    },
  };
};
