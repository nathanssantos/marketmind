import { vi } from 'vitest';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';

const EXCHANGE_TIME = 1_700_000_000_000;
const FIRST_ORDER_ID = 9001;
const FIRST_ALGO_ID = 7001;
const QUANTITY_DECIMALS = 8;
const COMMISSION_PER_UNIT = 10;
const MARK_PRICE = 50_000;
const RESTING_STATUSES = ['NEW', 'PARTIALLY_FILLED'];
const CLIENT_ID_OF_THE_APP = 'x-15PC4ZJy';
const NOTHING_TO_REDUCE = { code: -2022, message: 'ReduceOnly Order is rejected.' };
const UNKNOWN_ORDER = { code: -2011, message: 'Unknown order sent.' };

type Side = 'BUY' | 'SELL';
type EndOfAnOrder = 'CANCELED' | 'EXPIRED' | 'REJECTED';

interface OrderRequest {
  symbol: string;
  side: Side;
  type: string;
  quantity?: number;
  price?: number;
  newClientOrderId?: string;
  reduceOnly?: string;
}

export interface MarketOrderPlan {
  fills?: number;
  at?: number;
  leaves?: 'EXPIRED' | 'PARTIALLY_FILLED' | 'NEW';
  refusal?: Error;
  beforeTheRefusal?: () => void;
  lostAnswer?: Error;
  staysSilent?: 'AFTER_THE_FILL' | 'WITHOUT_RECEIVING_IT';
  beforeTheAnswer?: (orderId: string) => Promise<void>;
}

export interface MarketOrderReceived {
  side: Side;
  quantity: number;
  reduceOnly: boolean;
}

export interface PositionReadPlan {
  answersFlat?: boolean;
  refusal?: Error;
  beforeTheAnswer?: () => Promise<void>;
}

interface AlgoRequest {
  symbol: string;
  side: Side;
  type: string;
  quantity?: string;
  triggerPrice?: string;
  reduceOnly?: string;
  closePosition?: string;
  clientAlgoId?: string;
}

interface AccountOrder {
  orderId: number;
  clientOrderId: string;
  symbol: string;
  side: Side;
  type: string;
  status: string;
  price: number;
  originalQuantity: number;
  executedQuantity: number;
}

interface AccountAlgoOrder {
  algoId: number;
  clientAlgoId: string;
  symbol: string;
  side: Side;
  type: string;
  quantity: string;
  triggerPrice?: string;
  reduceOnly: boolean;
  closePosition: boolean;
}

interface EndOfAnAlgoOrder {
  algoStatus: 'CANCELED' | 'FINISHED';
  actualOrderId?: string;
}

interface AccountTrade {
  orderId: number;
  side: Side;
  quantity: number;
  price: number;
  commission: number;
}

interface AccountState {
  signedQuantity: number;
  entryPrice: number;
  orders: AccountOrder[];
  trades: AccountTrade[];
  workingAlgoOrders: AccountAlgoOrder[];
  algoOrdersSubmitted: AccountAlgoOrder[];
  endedAlgoOrders: Map<number, EndOfAnAlgoOrder>;
  beforeEachAlgoSubmission: () => Promise<void>;
  marketOrderPlans: MarketOrderPlan[];
  marketOrdersReceived: MarketOrderReceived[];
  positionReadPlans: PositionReadPlan[];
  positionReads: number;
  refusedCancels: Map<string, Error>;
  cancelRequests: string[];
}

const freshState = (): AccountState => ({
  signedQuantity: 0,
  entryPrice: 0,
  orders: [],
  trades: [],
  workingAlgoOrders: [],
  algoOrdersSubmitted: [],
  endedAlgoOrders: new Map(),
  beforeEachAlgoSubmission: async () => {},
  marketOrderPlans: [],
  marketOrdersReceived: [],
  positionReadPlans: [],
  positionReads: 0,
  refusedCancels: new Map(),
  cancelRequests: [],
});

let state = freshState();

const round = (value: number): number => Number(value.toFixed(QUANTITY_DECIMALS));

const execute = (order: AccountOrder, quantity: number, price: number): AccountTrade => {
  const signedTrade = order.side === 'BUY' ? quantity : -quantity;
  const signedQuantity = round(state.signedQuantity + signedTrade);
  const grows = Math.sign(state.signedQuantity) !== -Math.sign(signedTrade);
  if (grows) state.entryPrice = round((Math.abs(state.signedQuantity) * state.entryPrice + quantity * price) / Math.abs(signedQuantity));
  state.signedQuantity = signedQuantity;
  order.executedQuantity = round(order.executedQuantity + quantity);
  order.status = order.executedQuantity >= order.originalQuantity ? 'FILLED' : 'PARTIALLY_FILLED';
  const trade = { orderId: order.orderId, side: order.side, quantity, price, commission: round(quantity * COMMISSION_PER_UNIT) };
  state.trades.push(trade);
  return trade;
};

const averagePriceOf = (order: AccountOrder): number => {
  const trades = state.trades.filter((trade) => trade.orderId === order.orderId);
  if (trades.length === 0) return 0;
  return round(trades.reduce((sum, trade) => sum + trade.quantity * trade.price, 0) / order.executedQuantity);
};

const orderRow = (order: AccountOrder) => ({
  orderId: order.orderId,
  clientOrderId: order.clientOrderId,
  symbol: order.symbol,
  side: order.side,
  type: order.type,
  origType: order.type,
  status: order.status,
  price: String(order.price),
  avgPrice: String(averagePriceOf(order)),
  origQty: String(order.originalQuantity),
  executedQty: String(order.executedQuantity),
  cumQuote: '0',
  cummulativeQuoteQty: String(round(averagePriceOf(order) * order.executedQuantity)),
  timeInForce: 'GTC',
  reduceOnly: false,
  closePosition: false,
  positionSide: 'BOTH',
  stopPrice: '0',
  workingType: 'CONTRACT_PRICE',
  priceProtect: false,
  time: EXCHANGE_TIME,
  updateTime: EXCHANGE_TIME,
});

const algoRow = (order: AccountAlgoOrder) => ({
  algoId: order.algoId,
  clientAlgoId: order.clientAlgoId,
  algoType: 'CONDITIONAL',
  orderType: order.type,
  symbol: order.symbol,
  side: order.side,
  positionSide: 'BOTH',
  quantity: order.quantity,
  triggerPrice: order.triggerPrice,
  algoStatus: 'NEW',
  reduceOnly: order.reduceOnly,
  closePosition: order.closePosition,
  createTime: EXCHANGE_TIME,
  updateTime: EXCHANGE_TIME,
});

const findOrder = (orderId: number | string): AccountOrder => {
  const order = state.orders.find((candidate) => candidate.orderId === Number(orderId));
  if (!order) throw UNKNOWN_ORDER;
  return order;
};

const orderReport = (order: AccountOrder, execType: string, trade?: AccountTrade): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EXCHANGE_TIME,
  T: EXCHANGE_TIME,
  o: {
    s: order.symbol,
    c: order.clientOrderId,
    S: order.side,
    o: order.type,
    f: 'GTC',
    q: String(order.originalQuantity),
    p: String(order.price),
    ap: String(averagePriceOf(order)),
    sp: '0',
    x: execType,
    X: order.status,
    i: order.orderId,
    l: String(trade?.quantity ?? 0),
    z: String(order.executedQuantity),
    L: String(trade?.price ?? 0),
    n: String(trade?.commission ?? 0),
    N: 'USDT',
    T: EXCHANGE_TIME,
    t: state.trades.length,
    rp: '0',
    ps: 'BOTH',
  },
});

class FakeFuturesAccountClient {
  setTimeOffset(): void {}

  getTimeOffset(): number {
    return 0;
  }

  async setMarginType() {
    return { code: 200, msg: 'success' };
  }

  async getFuturesSymbolConfig() {
    return [{ symbol: 'BTCUSDT', marginType: 'CROSSED', leverage: '10' }];
  }

  async getMarkPrice({ symbol }: { symbol: string }) {
    return { symbol, markPrice: String(MARK_PRICE) };
  }

  async getAccountInformationV3() {
    return { positions: [], assets: [] };
  }

  async getPositionsV3() {
    state.positionReads += 1;
    const plan = state.positionReadPlans.shift();
    await plan?.beforeTheAnswer?.();
    if (plan?.refusal) throw plan.refusal;
    if (state.signedQuantity === 0 || plan?.answersFlat) return [];
    const entryPrice = String(state.entryPrice);
    return [{
      symbol: 'BTCUSDT',
      positionSide: 'BOTH',
      positionAmt: String(state.signedQuantity),
      entryPrice,
      breakEvenPrice: entryPrice,
      markPrice: String(MARK_PRICE),
      unRealizedProfit: '0',
      liquidationPrice: '45000',
      isolatedMargin: '0',
      notional: String(state.signedQuantity * MARK_PRICE),
      isolatedWallet: '0',
      updateTime: EXCHANGE_TIME,
    }];
  }

  async submitNewOrder(request: OrderRequest) {
    const plan = request.type === 'MARKET' ? state.marketOrderPlans.shift() : undefined;
    if (request.type === 'MARKET') {
      state.marketOrdersReceived.push({ side: request.side, quantity: Number(request.quantity), reduceOnly: request.reduceOnly === 'true' });
    }
    if (plan?.refusal) {
      plan.beforeTheRefusal?.();
      throw plan.refusal;
    }
    if (plan?.staysSilent === 'WITHOUT_RECEIVING_IT') return new Promise<never>(() => {});
    const reducesNothing = state.signedQuantity === 0 || (state.signedQuantity > 0) === (request.side === 'BUY');
    if (request.type === 'MARKET' && request.reduceOnly === 'true' && reducesNothing) throw NOTHING_TO_REDUCE;
    const order: AccountOrder = {
      orderId: FIRST_ORDER_ID + state.orders.length,
      clientOrderId: request.newClientOrderId ?? `client-order-${state.orders.length}`,
      symbol: request.symbol,
      side: request.side,
      type: request.type,
      status: 'NEW',
      price: Number(request.price ?? 0),
      originalQuantity: Number(request.quantity ?? 0),
      executedQuantity: 0,
    };
    state.orders.push(order);
    if (order.type === 'MARKET') {
      const quantity = plan?.fills ?? order.originalQuantity;
      if (quantity > 0) execute(order, quantity, plan?.at ?? MARK_PRICE);
      if (plan?.leaves) order.status = plan.leaves;
      await plan?.beforeTheAnswer?.(String(order.orderId));
      if (plan?.lostAnswer) throw plan.lostAnswer;
      if (plan?.staysSilent === 'AFTER_THE_FILL') return new Promise<never>(() => {});
    }
    return orderRow(order);
  }

  async cancelOrder({ orderId }: { orderId: number }) {
    const order = findOrder(orderId);
    if (!RESTING_STATUSES.includes(order.status)) throw UNKNOWN_ORDER;
    order.status = 'CANCELED';
    return orderRow(order);
  }

  async cancelAllOpenOrders() {
    for (const order of state.orders) if (RESTING_STATUSES.includes(order.status)) order.status = 'CANCELED';
    return { code: 200, msg: 'The operation of cancel all open order is done.' };
  }

  async getOrder({ orderId, origClientOrderId }: { orderId?: number; origClientOrderId?: string }) {
    const order = state.orders.find((candidate) => candidate.orderId === orderId || candidate.clientOrderId === origClientOrderId);
    if (!order) throw { code: -2013, message: 'Order does not exist.' };
    return orderRow(order);
  }

  async getAllOrders() {
    return state.orders.map(orderRow);
  }

  async getAllOpenOrders() {
    return state.orders.filter((order) => RESTING_STATUSES.includes(order.status)).map(orderRow);
  }

  async getAccountTrades({ symbol, orderId }: { symbol: string; orderId?: number }) {
    return state.trades
      .filter((trade) => orderId === undefined || trade.orderId === Number(orderId))
      .map((trade, index) => ({
        symbol,
        id: index + 1,
        orderId: trade.orderId,
        side: trade.side,
        positionSide: 'BOTH',
        price: String(trade.price),
        qty: String(trade.quantity),
        realizedPnl: '0',
        commission: String(trade.commission),
        commissionAsset: 'USDT',
        time: EXCHANGE_TIME,
      }));
  }

  async submitNewAlgoOrder(request: AlgoRequest) {
    await state.beforeEachAlgoSubmission();
    const order: AccountAlgoOrder = {
      algoId: FIRST_ALGO_ID + state.algoOrdersSubmitted.length,
      clientAlgoId: request.clientAlgoId ?? `${CLIENT_ID_OF_THE_APP}-${state.algoOrdersSubmitted.length}`,
      symbol: request.symbol,
      side: request.side,
      type: request.type,
      quantity: String(request.quantity ?? '0'),
      triggerPrice: request.triggerPrice,
      reduceOnly: request.reduceOnly === 'true',
      closePosition: request.closePosition === 'true',
    };
    state.algoOrdersSubmitted.push(order);
    state.workingAlgoOrders.push(order);
    return algoRow(order);
  }

  async cancelAlgoOrder({ algoId }: { algoId: number }) {
    state.cancelRequests.push(String(algoId));
    const refusal = state.refusedCancels.get(String(algoId));
    if (refusal) throw refusal;
    if (!state.workingAlgoOrders.some((order) => order.algoId === Number(algoId))) throw UNKNOWN_ORDER;
    state.workingAlgoOrders = state.workingAlgoOrders.filter((order) => order.algoId !== Number(algoId));
    state.endedAlgoOrders.set(Number(algoId), { algoStatus: 'CANCELED' });
    return { algoId };
  }

  async getAlgoOrder({ algoId, clientAlgoId }: { algoId?: number; clientAlgoId?: string }) {
    const order = state.algoOrdersSubmitted.find((candidate) => candidate.algoId === Number(algoId) || candidate.clientAlgoId === clientAlgoId);
    if (!order) throw { code: -2013, message: 'Order does not exist.' };
    return { ...algoRow(order), ...state.endedAlgoOrders.get(order.algoId) };
  }

  async getOpenAlgoOrders() {
    return state.workingAlgoOrders.map(algoRow);
  }
}

export const fakeFuturesAccount = {
  MARK_PRICE,
  COMMISSION_PER_UNIT,
  Client: FakeFuturesAccountClient,
  reset: (): void => {
    state = freshState();
  },
  hold: (signedQuantity: number, entryPrice: number): void => {
    state.signedQuantity = signedQuantity;
    state.entryPrice = entryPrice;
  },
  closeOnTheExchange: (): void => {
    const side: Side = state.signedQuantity > 0 ? 'SELL' : 'BUY';
    const quantity = Math.abs(state.signedQuantity);
    const order: AccountOrder = {
      orderId: FIRST_ORDER_ID + state.orders.length, clientOrderId: `closed-on-the-exchange-${state.orders.length}`, symbol: 'BTCUSDT', side, type: 'MARKET', status: 'NEW',
      price: 0, originalQuantity: quantity, executedQuantity: 0,
    };
    state.orders.push(order);
    execute(order, quantity, MARK_PRICE);
  },
  positionQuantity: (): number => Math.abs(state.signedQuantity),
  planMarketOrders: (...plans: MarketOrderPlan[]): void => {
    state.marketOrderPlans = plans;
  },
  marketOrdersReceived: (): MarketOrderReceived[] => state.marketOrdersReceived,
  planPositionReads: (...plans: PositionReadPlan[]): void => {
    state.positionReadPlans = plans;
  },
  positionReads: (): number => state.positionReads,
  refuseCancelOf: (algoId: string, refusal: Error): void => {
    state.refusedCancels.set(algoId, refusal);
  },
  acceptCancels: (): void => state.refusedCancels.clear(),
  cancelRequestsFor: (algoId: string): number => state.cancelRequests.filter((id) => id === algoId).length,
  triggerProtection: (algoId: string, { fills }: { fills: boolean }): void => {
    const protection = state.workingAlgoOrders.find((order) => String(order.algoId) === algoId);
    if (!protection) throw new Error(`No working protection order ${algoId} on the fake account`);
    state.workingAlgoOrders = state.workingAlgoOrders.filter((order) => order !== protection);
    const marketOrder: AccountOrder = {
      orderId: FIRST_ORDER_ID + state.orders.length,
      clientOrderId: protection.clientAlgoId,
      symbol: protection.symbol,
      side: protection.side,
      type: 'MARKET',
      status: fills ? 'NEW' : 'EXPIRED',
      price: 0,
      originalQuantity: parseFloat(protection.quantity),
      executedQuantity: 0,
    };
    state.orders.push(marketOrder);
    state.endedAlgoOrders.set(protection.algoId, { algoStatus: 'FINISHED', actualOrderId: String(marketOrder.orderId) });
    if (fills) execute(marketOrder, marketOrder.originalQuantity, parseFloat(protection.triggerPrice ?? '0'));
  },
  reportOf: (orderId: string): FuturesOrderUpdate => {
    const order = findOrder(orderId);
    const lastTrade = state.trades.filter((trade) => trade.orderId === order.orderId).at(-1);
    return orderReport(order, RESTING_STATUSES.includes(order.status) || order.status === 'FILLED' ? 'TRADE' : order.status, lastTrade);
  },
  lastOrderId: (): string => String(state.orders.at(-1)?.orderId),
  restingQuantity: (orderId: string): number => {
    const order = findOrder(orderId);
    return RESTING_STATUSES.includes(order.status) ? round(order.originalQuantity - order.executedQuantity) : 0;
  },
  fill: (orderId: string, quantity: number, price: number): FuturesOrderUpdate => {
    const order = findOrder(orderId);
    return orderReport(order, 'TRADE', execute(order, quantity, price));
  },
  fillWithoutAReport: (orderId: string, quantity: number, price: number): void => {
    const order = findOrder(orderId);
    execute(order, quantity, price);
  },
  end: (orderId: string, status: EndOfAnOrder): FuturesOrderUpdate => {
    const order = findOrder(orderId);
    order.status = status;
    return orderReport(order, status);
  },
  triggerConditionalEntry: (price: number): string => {
    const entry = state.workingAlgoOrders.find((order) => !order.reduceOnly);
    if (!entry) throw new Error('No conditional entry on the fake account');
    state.workingAlgoOrders = state.workingAlgoOrders.filter((order) => order !== entry);
    const marketOrder: AccountOrder = {
      orderId: FIRST_ORDER_ID + state.orders.length,
      clientOrderId: entry.clientAlgoId,
      symbol: entry.symbol,
      side: entry.side,
      type: 'MARKET',
      status: 'NEW',
      price: 0,
      originalQuantity: parseFloat(entry.quantity),
      executedQuantity: 0,
    };
    state.orders.push(marketOrder);
    state.endedAlgoOrders.set(entry.algoId, { algoStatus: 'FINISHED', actualOrderId: String(marketOrder.orderId) });
    execute(marketOrder, marketOrder.originalQuantity, price);
    return String(entry.algoId);
  },
  reportOfTheLastOrder: (): FuturesOrderUpdate => {
    const order = state.orders.at(-1)!;
    return orderReport(order, 'TRADE', state.trades.at(-1));
  },
  workingProtection: (): Array<[type: string, triggerPrice: number, quantity: number]> =>
    state.workingAlgoOrders
      .filter((order) => order.reduceOnly)
      .map((order): [string, number, number] => [order.type, parseFloat(order.triggerPrice ?? '0'), parseFloat(order.quantity)])
      .sort(([firstType, firstPrice, firstQuantity], [secondType, secondPrice, secondQuantity]) =>
        firstType.localeCompare(secondType) || firstPrice - secondPrice || firstQuantity - secondQuantity),
  workingAlgoIds: (): string[] => state.workingAlgoOrders.map((order) => String(order.algoId)),
  algoOrdersSubmitted: (): number => state.algoOrdersSubmitted.length,
  beforeEachAlgoSubmission: (hold: () => Promise<void>): void => {
    state.beforeEachAlgoSubmission = hold;
  },
};

export const binanceSdkWithFakeFuturesAccount = async (): Promise<Record<string, unknown>> => ({
  ...(await vi.importActual<typeof import('binance')>('binance')),
  USDMClient: FakeFuturesAccountClient,
  MainClient: FakeFuturesAccountClient,
});
