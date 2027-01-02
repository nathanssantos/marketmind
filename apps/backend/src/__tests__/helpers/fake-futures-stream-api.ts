import type { USDMClient } from 'binance';
import { generateNewOrderId } from 'binance';
import type { FuturesAlgoOrderParams } from '../../exchange';
import type { FakeFuturesExchange } from './fake-futures-exchange';

const UNKNOWN_ORDER_CODE = -2011;
const UNKNOWN_ORDER_MESSAGE = 'Unknown order sent.';
const MISSING_ORDER_CODE = -2013;
const MISSING_ORDER_MESSAGE = 'Order does not exist.';
const SDK_ORDER_ID_NETWORK = 'usdm';
const HAND_PLACED_CLIENT_ID_PREFIX = 'web_';
const FLAT = '0';
const REGULAR_ORDER_QUANTITY = '0.01';
const UNUSED_AMOUNT = '0';
const UNUSED_TIMESTAMP = 0;
const FIRST_MARKET_ORDER_ID = 5_000_000_001;
const FIRST_ORDER_ID_PLACED_BY_AN_ALGO_ORDER = 6_000_000_001;
const ALGO_ORDER_STILL_OPEN = 'NEW';
const ALGO_ORDER_FIRED = 'FINISHED';
const ORDER_STILL_OPEN = 'NEW';
const ORDER_FILLED = 'FILLED';
const ORDER_FILLED_IN_PART = 'PARTIALLY_FILLED';
const ORDER_CANCELED = 'CANCELED';

export type OrderIssuer = 'app' | 'hand';

export type UnfilledOrderEnd = 'CANCELED' | 'EXPIRED';

interface EndedRegularOrder {
  status: string;
  executedQuantity: string;
}

interface EndedAlgoOrder {
  algoStatus: string;
  placedOrderId?: string;
  firedAt?: number;
}

interface RegularOrderParams {
  issuedBy?: OrderIssuer;
  reduceOnly?: boolean;
}

interface MarketOrderReceived {
  side: 'BUY' | 'SELL';
  quantity: string;
  reduceOnly: boolean;
}

interface ClosingTrade {
  side: 'BUY' | 'SELL';
  price: string;
  quantity: string;
  realizedPnl: string;
  commission: string;
}

interface EntryTrade {
  orderId: string;
  side: 'BUY' | 'SELL';
  price: string;
  quantity: string;
  commission: string;
}

interface AccountTrade extends ClosingTrade {
  orderId?: string;
}

interface HeldRead {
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
  leaveOnExchange: (quantity: string, averageEntry?: string) => void;
  failOpenOrderReads: (error: Error) => void;
  answerOpenOrderReads: () => void;
  refuseMarketOrders: (error: Error) => void;
  holdNextPositionRead: () => HeldRead;
  holdNextOpenOrdersRead: () => HeldRead;
  fillRegularOrder: (orderId: string, quantity: string) => Promise<void>;
  fillPartOfRegularOrder: (orderId: string, filledQuantity: string) => void;
  endRegularOrderUnfilled: (orderId: string, end: UnfilledOrderEnd) => Promise<void>;
  cancelRegularOrderAfterAPartialFill: (orderId: string, filledQuantity: string) => Promise<void>;
  fireAlgoOrder: (algoId: string, filledQuantity: string, firedAt?: number) => Promise<void>;
  endAlgoOrderUnfilled: (algoId: string, end: UnfilledOrderEnd) => Promise<void>;
  failOrderLookups: (error: Error) => void;
  reset: () => void;
}

const unknownOrder = (): Error => Object.assign(new Error(UNKNOWN_ORDER_MESSAGE), { code: UNKNOWN_ORDER_CODE });

const missingOrder = (): Error => Object.assign(new Error(MISSING_ORDER_MESSAGE), { code: MISSING_ORDER_CODE });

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
  let averageEntryOnExchange = entryPrice;
  let openOrderReadFailure: Error | null = null;
  let marketOrderRefusal: Error | null = null;
  let positionReadGate: ReadGate | null = null;
  let openOrdersReadGate: ReadGate | null = null;
  let endedRegularOrders = new Map<string, EndedRegularOrder>();
  let partsFilled = new Map<string, string>();
  let endedAlgoOrders = new Map<string, EndedAlgoOrder>();
  let orderLookupFailure: Error | null = null;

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
      endedRegularOrders.set(requestedId, { status: ORDER_CANCELED, executedQuantity: partsFilled.get(requestedId) ?? UNUSED_AMOUNT });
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
    getOrder: async ({ orderId }: { orderId: number }) => {
      if (orderLookupFailure) throw orderLookupFailure;
      const requestedId = String(orderId);
      const ended = endedRegularOrders.get(requestedId);
      if (ended) {
        const origQty = ended.status === ORDER_FILLED ? ended.executedQuantity : REGULAR_ORDER_QUANTITY;
        return { orderId, symbol, status: ended.status, origQty, executedQty: ended.executedQuantity, avgPrice: entryPrice };
      }
      if (!exchange.openRegularOrderIds().includes(requestedId)) throw missingOrder();
      const part = partsFilled.get(requestedId);
      return part
        ? { orderId, symbol, status: ORDER_FILLED_IN_PART, origQty: REGULAR_ORDER_QUANTITY, executedQty: part, avgPrice: entryPrice }
        : { orderId, symbol, status: ORDER_STILL_OPEN, origQty: REGULAR_ORDER_QUANTITY, executedQty: UNUSED_AMOUNT, avgPrice: UNUSED_AMOUNT };
    },
    getAlgoOrder: async ({ algoId }: { algoId: number }) => {
      if (orderLookupFailure) throw orderLookupFailure;
      const requestedId = String(algoId);
      const ended = endedAlgoOrders.get(requestedId);
      if (ended) return { algoId, symbol, algoStatus: ended.algoStatus, actualOrderId: ended.placedOrderId ?? '', updateTime: ended.firedAt ?? UNUSED_TIMESTAMP };
      if (!(await openAlgoOrders()).some((order) => order.algoId === requestedId)) throw missingOrder();
      return { algoId, symbol, algoStatus: ALGO_ORDER_STILL_OPEN, actualOrderId: '' };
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
      const gate = positionReadGate;
      positionReadGate = null;
      await waitAt(gate);
      return [
        {
          symbol,
          positionSide: 'BOTH',
          positionAmt: quantityOnExchange,
          entryPrice: averageEntryOnExchange,
          breakEvenPrice: averageEntryOnExchange,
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
    getAccountInformationV3: async () => ({ positions: [], assets: [] }),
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
    leaveOnExchange: (quantity, averageEntry = entryPrice) => {
      quantityOnExchange = quantity;
      averageEntryOnExchange = averageEntry;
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
    fillRegularOrder: async (orderId, quantity) => {
      await exchange.client.cancelOrder(symbol, orderId);
      endedRegularOrders.set(orderId, { status: ORDER_FILLED, executedQuantity: quantity });
    },
    fillPartOfRegularOrder: (orderId, filledQuantity) => {
      partsFilled.set(orderId, filledQuantity);
    },
    endRegularOrderUnfilled: async (orderId, end) => {
      await exchange.client.cancelOrder(symbol, orderId);
      endedRegularOrders.set(orderId, { status: end, executedQuantity: UNUSED_AMOUNT });
    },
    cancelRegularOrderAfterAPartialFill: async (orderId, filledQuantity) => {
      await exchange.client.cancelOrder(symbol, orderId);
      endedRegularOrders.set(orderId, { status: ORDER_CANCELED, executedQuantity: filledQuantity });
    },
    fireAlgoOrder: async (algoId, filledQuantity, firedAt = Date.now()) => {
      const placedOrderId = String(FIRST_ORDER_ID_PLACED_BY_AN_ALGO_ORDER + endedAlgoOrders.size);
      await exchange.client.cancelAlgoOrder(algoId);
      endedRegularOrders.set(placedOrderId, { status: ORDER_FILLED, executedQuantity: filledQuantity });
      endedAlgoOrders.set(algoId, { algoStatus: ALGO_ORDER_FIRED, placedOrderId, firedAt });
    },
    endAlgoOrderUnfilled: async (algoId, end) => {
      await exchange.client.cancelAlgoOrder(algoId);
      endedAlgoOrders.set(algoId, { algoStatus: end });
    },
    failOrderLookups: (error) => {
      orderLookupFailure = error;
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
      endedRegularOrders = new Map();
      partsFilled = new Map();
      endedAlgoOrders = new Map();
      orderLookupFailure = null;
    },
  };
};
