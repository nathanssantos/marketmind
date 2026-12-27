import type { Wallet } from '../../db/schema';
import type { FuturesAlgoOrder, FuturesAlgoOrderParams, IExchangeFuturesClient } from '../../exchange';
import { generateFuturesClientOrderId } from '../../services/trading/submit-outcome-recovery';

const FIRST_ALGO_ID = 7_000_000_001;
const FIRST_REGULAR_ORDER_ID = 3_000_000_001;
const ORDER_TIMESTAMP = 1_700_000_000_000;
const PAPER_WALLET_REFUSAL = 'Paper wallets cannot execute real exchange orders';

export type FakeFuturesClient = Pick<IExchangeFuturesClient, 'submitAlgoOrder' | 'cancelAlgoOrder' | 'getOpenAlgoOrders' | 'cancelOrder'>;

type AlgoOrderType = FuturesAlgoOrderParams['type'];

export interface FakeFuturesExchange {
  client: FakeFuturesClient;
  clientFor: (wallet: Pick<Wallet, 'walletType'>) => FakeFuturesClient;
  placeAlgoOrder: (params: FuturesAlgoOrderParams) => FuturesAlgoOrder;
  placeRegularOrder: () => string;
  openRegularOrderIds: () => string[];
  openAlgoOrders: (type: AlgoOrderType) => FuturesAlgoOrder[];
  openCountAfterEachRequest: (type: AlgoOrderType) => number[];
  acceptedSubmissions: (type: AlgoOrderType) => FuturesAlgoOrder[];
  rejectNewOrders: (error: Error, onlyOfType?: AlgoOrderType) => void;
  acceptNewOrders: () => void;
  rejectCancels: (error: Error) => void;
  acceptCancels: () => void;
  cancelRequests: () => number;
  reset: () => void;
}

export const createFakeFuturesExchange = (): FakeFuturesExchange => {
  let nextAlgoId = FIRST_ALGO_ID;
  let nextRegularOrderId = FIRST_REGULAR_ORDER_ID;
  let openOrders: FuturesAlgoOrder[] = [];
  let openRegularOrderIds: string[] = [];
  let openOrdersAfterEachRequest: FuturesAlgoOrder[][] = [];
  let acceptedSubmissions: FuturesAlgoOrder[] = [];
  let newOrderRejection: { error: Error; onlyOfType?: AlgoOrderType } | null = null;
  let cancelRejection: Error | null = null;
  let cancelRequests = 0;

  const placeAlgoOrder = (params: FuturesAlgoOrderParams): FuturesAlgoOrder => {
    const order: FuturesAlgoOrder = {
      algoId: String(nextAlgoId),
      clientAlgoId: params.clientAlgoId ?? generateFuturesClientOrderId(),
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
      if (newOrderRejection && (!newOrderRejection.onlyOfType || newOrderRejection.onlyOfType === params.type)) {
        recordRequest();
        throw newOrderRejection.error;
      }
      const order = placeAlgoOrder(params);
      acceptedSubmissions = [...acceptedSubmissions, order];
      recordRequest();
      return order;
    },
    cancelAlgoOrder: async (algoId) => {
      cancelRequests += 1;
      if (cancelRejection) {
        recordRequest();
        throw cancelRejection;
      }
      openOrders = openOrders.filter((order) => order.algoId !== algoId);
      recordRequest();
    },
    getOpenAlgoOrders: async (symbol) => openOrders.filter((order) => !symbol || order.symbol === symbol),
    cancelOrder: async (_symbol, orderId) => {
      cancelRequests += 1;
      if (cancelRejection) throw cancelRejection;
      openRegularOrderIds = openRegularOrderIds.filter((openOrderId) => openOrderId !== orderId);
    },
  };

  return {
    client,
    clientFor: (wallet) => {
      if (wallet.walletType === 'paper') throw new Error(PAPER_WALLET_REFUSAL);
      return client;
    },
    placeAlgoOrder,
    placeRegularOrder,
    openRegularOrderIds: () => openRegularOrderIds,
    openAlgoOrders: (type) => openOrders.filter((order) => order.type === type),
    openCountAfterEachRequest: (type) =>
      openOrdersAfterEachRequest.map((orders) => orders.filter((order) => order.type === type).length),
    acceptedSubmissions: (type) => acceptedSubmissions.filter((order) => order.type === type),
    rejectNewOrders: (error, onlyOfType) => {
      newOrderRejection = { error, onlyOfType };
    },
    acceptNewOrders: () => {
      newOrderRejection = null;
    },
    rejectCancels: (error) => {
      cancelRejection = error;
    },
    acceptCancels: () => {
      cancelRejection = null;
    },
    cancelRequests: () => cancelRequests,
    reset: () => {
      openOrders = [];
      openRegularOrderIds = [];
      openOrdersAfterEachRequest = [];
      acceptedSubmissions = [];
      newOrderRejection = null;
      cancelRejection = null;
      cancelRequests = 0;
    },
  };
};
