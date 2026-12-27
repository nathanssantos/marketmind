import type { USDMClient } from 'binance';
import { generateNewOrderId } from 'binance';
import type { FuturesAlgoOrderParams } from '../../exchange';
import type { FakeFuturesExchange } from './fake-futures-exchange';

const UNKNOWN_ORDER_CODE = -2011;
const UNKNOWN_ORDER_MESSAGE = 'Unknown order sent.';
const SDK_ORDER_ID_NETWORK = 'usdm';
const HAND_PLACED_CLIENT_ID_PREFIX = 'web_';
const FLAT = '0';
const UNUSED_AMOUNT = '0';
const UNUSED_TIMESTAMP = 0;
const FIRST_MARKET_ORDER_ID = 5_000_000_001;

export type OrderIssuer = 'app' | 'hand';

interface RegularOrderParams {
  issuedBy?: OrderIssuer;
  reduceOnly?: boolean;
}

export interface MarketOrderReceived {
  side: 'BUY' | 'SELL';
  quantity: string;
  reduceOnly: boolean;
}

export interface ClosingTrade {
  side: 'BUY' | 'SELL';
  price: string;
  quantity: string;
  realizedPnl: string;
  commission: string;
}

export interface EntryTrade {
  orderId: string;
  side: 'BUY' | 'SELL';
  price: string;
  quantity: string;
  commission: string;
}

interface AccountTrade extends ClosingTrade {
  orderId?: string;
}

export interface HeldRead {
  reached: Promise<void>;
  release: () => void;
}

interface ReadGate {
  markReached: () => void;
  released: Promise<void>;
}

interface FakeFuturesStreamApiOptions {
  exchange: FakeFuturesExchange;
  symbol: string;
  entryPrice: string;
  leverage: number;
}

export interface FakeFuturesStreamApi {
  apiClient: USDMClient;
  placeRegularOrder: (params?: RegularOrderParams) => string;
  placeAlgoOrder: (params: FuturesAlgoOrderParams, issuedBy?: OrderIssuer) => string;
  cancelRequestsFor: (orderId: string) => string[];
  cancelRequestsReceived: () => string[];
  marketOrdersReceived: () => MarketOrderReceived[];
  recordClosingTrade: (trade: ClosingTrade) => void;
  recordEntryTrade: (trade: EntryTrade) => void;
  leaveOnExchange: (quantity: string) => void;
  failOpenOrderReads: (error: Error) => void;
  answerOpenOrderReads: () => void;
  refuseMarketOrders: (error: Error) => void;
  holdNextPositionRead: () => HeldRead;
  holdNextOpenOrdersRead: () => HeldRead;
  reset: () => void;
}

const unknownOrder = (): Error => Object.assign(new Error(UNKNOWN_ORDER_MESSAGE), { code: UNKNOWN_ORDER_CODE });

const clientIdIssuedBy = (issuer: OrderIssuer, orderId: string): string =>
  issuer === 'app' ? generateNewOrderId(SDK_ORDER_ID_NETWORK) : `${HAND_PLACED_CLIENT_ID_PREFIX}${orderId}`;

const holdRead = (): { gate: ReadGate; held: HeldRead } => {
  let markReached: () => void = () => undefined;
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    markReached = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate: { markReached, released }, held: { reached, release } };
};

const waitAt = async (gate: ReadGate | null): Promise<void> => {
  if (!gate) return;
  gate.markReached();
  await gate.released;
};

export const createFakeFuturesStreamApi = ({ exchange, symbol, entryPrice, leverage }: FakeFuturesStreamApiOptions): FakeFuturesStreamApi => {
  let cancelRequests: string[] = [];
  let marketOrders: MarketOrderReceived[] = [];
  let accountTrades: AccountTrade[] = [];
  let clientIds = new Map<string, string>();
  let reduceOnlyRegularOrderIds = new Set<string>();
  let quantityOnExchange = FLAT;
  let openOrderReadFailure: Error | null = null;
  let marketOrderRefusal: Error | null = null;
  let positionReadGate: ReadGate | null = null;
  let openOrdersReadGate: ReadGate | null = null;

  const clientIdOf = (orderId: string): string => {
    const known = clientIds.get(orderId);
    if (known) return known;
    const issued = clientIdIssuedBy('app', orderId);
    clientIds.set(orderId, issued);
    return issued;
  };

  const openAlgoOrders = () => exchange.client.getOpenAlgoOrders(symbol);

  const apiClient = {
    cancelAlgoOrder: async ({ algoId }: { algoId: number }) => {
      const requestedId = String(algoId);
      cancelRequests = [...cancelRequests, requestedId];
      if (!(await openAlgoOrders()).some((order) => order.algoId === requestedId)) throw unknownOrder();
      await exchange.client.cancelAlgoOrder(requestedId);
    },
    cancelOrder: async ({ orderId }: { orderId: number }) => {
      const requestedId = String(orderId);
      cancelRequests = [...cancelRequests, requestedId];
      if (!exchange.openRegularOrderIds().includes(requestedId)) throw unknownOrder();
      await exchange.client.cancelOrder(symbol, requestedId);
    },
    submitNewOrder: async ({ side, quantity, reduceOnly }: { side: 'BUY' | 'SELL'; quantity: number; reduceOnly?: string }) => {
      if (marketOrderRefusal) throw marketOrderRefusal;
      const filledQuantity = String(quantity);
      marketOrders = [...marketOrders, { side, quantity: filledQuantity, reduceOnly: reduceOnly === 'true' }];
      quantityOnExchange = FLAT;
      return {
        orderId: FIRST_MARKET_ORDER_ID + marketOrders.length,
        symbol,
        status: 'FILLED',
        clientOrderId: clientIdIssuedBy('app', symbol),
        price: UNUSED_AMOUNT,
        avgPrice: entryPrice,
        origQty: filledQuantity,
        executedQty: filledQuantity,
        type: 'MARKET',
        side,
        reduceOnly: reduceOnly === 'true',
        updateTime: UNUSED_TIMESTAMP,
      };
    },
    cancelAllOpenOrders: async () => {
      for (const orderId of exchange.openRegularOrderIds()) await exchange.client.cancelOrder(symbol, orderId);
    },
    cancelAllAlgoOpenOrders: async () => {
      for (const order of await openAlgoOrders()) await exchange.client.cancelAlgoOrder(order.algoId);
    },
    getAllOpenOrders: async () => {
      await waitAt(openOrdersReadGate);
      openOrdersReadGate = null;
      if (openOrderReadFailure) throw openOrderReadFailure;
      return exchange.openRegularOrderIds().map((orderId) => ({
        orderId: Number(orderId),
        symbol,
        status: 'NEW',
        clientOrderId: clientIdOf(orderId),
        price: entryPrice,
        avgPrice: UNUSED_AMOUNT,
        origQty: UNUSED_AMOUNT,
        executedQty: UNUSED_AMOUNT,
        cumQuote: UNUSED_AMOUNT,
        timeInForce: 'GTC',
        type: 'LIMIT',
        reduceOnly: reduceOnlyRegularOrderIds.has(orderId),
        closePosition: false,
        side: 'BUY',
        positionSide: 'BOTH',
        stopPrice: UNUSED_AMOUNT,
        workingType: 'CONTRACT_PRICE',
        priceProtect: false,
        origType: 'LIMIT',
        updateTime: UNUSED_TIMESTAMP,
      }));
    },
    getOpenAlgoOrders: async () => {
      await waitAt(openOrdersReadGate);
      openOrdersReadGate = null;
      if (openOrderReadFailure) throw openOrderReadFailure;
      return (await openAlgoOrders()).map((order) => ({
        algoId: Number(order.algoId),
        clientAlgoId: clientIdOf(order.algoId),
        symbol: order.symbol,
        side: order.side,
        positionSide: order.positionSide,
        orderType: order.type,
        quantity: order.quantity,
        triggerPrice: order.triggerPrice,
        algoStatus: order.algoStatus,
        reduceOnly: order.reduceOnly,
        closePosition: order.closePosition,
        createTime: order.createTime,
        updateTime: order.updateTime,
      }));
    },
    getAccountTrades: async () =>
      accountTrades.map((trade) => ({
        symbol,
        orderId: trade.orderId,
        side: trade.side,
        price: trade.price,
        qty: trade.quantity,
        realizedPnl: trade.realizedPnl,
        commission: trade.commission,
        time: UNUSED_TIMESTAMP,
      })),
    getPositionsV3: async () => {
      await waitAt(positionReadGate);
      positionReadGate = null;
      return [
        {
          symbol,
          positionSide: 'BOTH',
          positionAmt: quantityOnExchange,
          entryPrice,
          breakEvenPrice: entryPrice,
          markPrice: entryPrice,
          unRealizedProfit: UNUSED_AMOUNT,
          liquidationPrice: UNUSED_AMOUNT,
          isolatedMargin: UNUSED_AMOUNT,
          notional: UNUSED_AMOUNT,
          isolatedWallet: UNUSED_AMOUNT,
          updateTime: UNUSED_TIMESTAMP,
        },
      ];
    },
    getFuturesSymbolConfig: async () => [{ symbol, marginType: 'CROSSED', leverage }],
    getAccountInformationV3: async () => ({ positions: [] }),
  } as unknown as USDMClient;

  return {
    apiClient,
    placeRegularOrder: ({ issuedBy = 'app', reduceOnly = false } = {}) => {
      const orderId = exchange.placeRegularOrder();
      clientIds.set(orderId, clientIdIssuedBy(issuedBy, orderId));
      if (reduceOnly) reduceOnlyRegularOrderIds.add(orderId);
      return orderId;
    },
    placeAlgoOrder: (params, issuedBy = 'app') => {
      const { algoId } = exchange.placeAlgoOrder(params);
      clientIds.set(algoId, clientIdIssuedBy(issuedBy, algoId));
      return algoId;
    },
    cancelRequestsFor: (orderId) => cancelRequests.filter((requestedId) => requestedId === orderId),
    cancelRequestsReceived: () => cancelRequests,
    marketOrdersReceived: () => marketOrders,
    recordClosingTrade: (trade) => {
      accountTrades = [...accountTrades, trade];
    },
    recordEntryTrade: (trade) => {
      accountTrades = [...accountTrades, { ...trade, realizedPnl: UNUSED_AMOUNT }];
    },
    leaveOnExchange: (quantity) => {
      quantityOnExchange = quantity;
    },
    failOpenOrderReads: (error) => {
      openOrderReadFailure = error;
    },
    answerOpenOrderReads: () => {
      openOrderReadFailure = null;
    },
    refuseMarketOrders: (error) => {
      marketOrderRefusal = error;
    },
    holdNextPositionRead: () => {
      const { gate, held } = holdRead();
      positionReadGate = gate;
      return held;
    },
    holdNextOpenOrdersRead: () => {
      const { gate, held } = holdRead();
      openOrdersReadGate = gate;
      return held;
    },
    reset: () => {
      cancelRequests = [];
      marketOrders = [];
      accountTrades = [];
      clientIds = new Map();
      reduceOnlyRegularOrderIds = new Set();
      quantityOnExchange = FLAT;
      openOrderReadFailure = null;
      marketOrderRefusal = null;
      positionReadGate = null;
      openOrdersReadGate = null;
    },
  };
};
