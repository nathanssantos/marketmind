import type { RawAccountTrade, SpotOrder } from 'binance';
import { vi } from 'vitest';
import type { SpotExecutionReport } from '../../services/user-stream';

type Side = 'BUY' | 'SELL';
type FeeAsset = 'BTC' | 'USDT' | 'BNB';
type Balance = { free: number; locked: number };
type Refusal = { code: number; message: string };

interface AccountOrder {
  orderId: number;
  orderListId: number;
  clientOrderId: string;
  side: Side;
  type: string;
  status: SpotOrder['status'];
  price: number;
  stopPrice: number;
  origQty: number;
  executedQty: number;
  updatedAt: number;
}

interface NewOrder {
  symbol: string;
  side: Side;
  type: string;
  quantity: number | string;
  price?: number | string;
  stopPrice?: number | string;
  newClientOrderId?: string;
}

interface NewOrderPair {
  symbol: string;
  side: Side;
  quantity: number | string;
  aboveType: string;
  abovePrice?: number | string;
  aboveStopPrice?: number | string;
  belowType: string;
  belowPrice?: number | string;
  belowStopPrice?: number | string;
  aboveClientOrderId?: string;
  belowClientOrderId?: string;
  listClientOrderId?: string;
}

const SYMBOL = 'BTCUSDT';
const BNB_PRICE = 600;
const FEE_RATE = 0.001;
const FIRST_ORDER_ID = 7_000_000_001;
const FIRST_TRADE_ID = 9_000_000_001;
const FIRST_LIST_ID = 500;
const NO_LIST = -1;
const TIME = 1_766_700_000_000;
const WORKING: ReadonlySet<string> = new Set(['NEW', 'PARTIALLY_FILLED']);
const UNKNOWN_ORDER: Refusal = { code: -2011, message: 'Unknown order sent.' };
const NO_SUCH_ORDER: Refusal = { code: -2013, message: 'Order does not exist.' };
const NO_BALANCE: Refusal = { code: -2010, message: 'Account has insufficient balance for requested action.' };
const NOT_ANSWERED: Refusal = { code: -1007, message: 'Timeout waiting for response from backend server. Send status unknown; execution status unknown.' };
const WOULD_TRIGGER: Refusal = { code: -2010, message: 'Stop price would trigger immediately.' };

const round = (value: number): number => Number(value.toFixed(8));

const freshState = () => ({
  marketPrice: 50_000,
  feeAsset: 'USDT' as FeeAsset,
  areSalesChargedInTheCoinSold: false,
  base: { free: 0, locked: 0 } as Balance,
  quote: { free: 10_000, locked: 0 } as Balance,
  orders: [] as AccountOrder[],
  trades: [] as RawAccountTrade[],
  requests: [] as string[],
  tradeReadsWithoutTheLast: 0,
  marketPieces: [] as number[],
  refusals: new Map<string, Array<Refusal | null>>(),
  lostAnswers: new Map<string, number>(),
  nextListId: FIRST_LIST_ID,
});

let state = freshState();

const findOrder = (orderId: number | string): AccountOrder => {
  const order = state.orders.find((candidate) => candidate.orderId === Number(orderId));
  if (!order) throw NO_SUCH_ORDER;
  return order;
};

const receive = (request: string): void => {
  state.requests.push(request);
  const refusal = state.refusals.get(request)?.shift();
  if (refusal) throw refusal;
};

const answer = <T>(request: string, body: T): T => {
  const failedLookups = state.lostAnswers.get(request);
  if (failedLookups === undefined) return body;
  state.lostAnswers.delete(request);
  state.refusals.set('getOrder', [...state.refusals.get('getOrder') ?? [], ...Array<Refusal>(failedLookups).fill(NOT_ANSWERED)]);
  throw NOT_ANSWERED;
};

const rowOf = (order: AccountOrder): SpotOrder => ({
  symbol: SYMBOL,
  orderId: order.orderId,
  orderListId: order.orderListId,
  clientOrderId: order.clientOrderId,
  price: String(order.price),
  origQty: String(order.origQty),
  executedQty: String(order.executedQty),
  cummulativeQuoteQty: String(state.trades.filter(({ orderId }) => orderId === order.orderId).reduce((total, { quoteQty }) => total + Number(quoteQty), 0)),
  status: order.status,
  timeInForce: 'GTC',
  type: order.type as SpotOrder['type'],
  side: order.side,
  stopPrice: String(order.stopPrice),
  icebergQty: '0',
  time: TIME,
  updateTime: order.updatedAt,
  isWorking: true,
  origQuoteOrderQty: '0',
  selfTradePreventionMode: 'NONE',
});

const quantityLeft = ({ origQty, executedQty }: AccountOrder): number => round(origQty - executedQty);

const lock = (balance: Balance, amount: number): void => {
  if (round(balance.free - amount) < 0) throw NO_BALANCE;
  balance.free = round(balance.free - amount);
  balance.locked = round(balance.locked + amount);
};

const release = (balance: Balance, amount: number): void => {
  balance.locked = round(balance.locked - amount);
  balance.free = round(balance.free + amount);
};

const buyLockPrice = ({ price, stopPrice }: AccountOrder): number => price || stopPrice || state.marketPrice;

const endOrder = (order: AccountOrder, status: SpotOrder['status']): void => {
  const isTheLastOfItsPair = !state.orders.some((other) => other !== order && other.orderListId === order.orderListId && order.orderListId !== NO_LIST && WORKING.has(other.status));
  if (order.side === 'BUY') release(state.quote, quantityLeft(order) * buyLockPrice(order));
  else if (isTheLastOfItsPair) release(state.base, quantityLeft(order));
  order.status = status;
  order.updatedAt = Date.now();
};

const siblingsOf = (order: AccountOrder): AccountOrder[] =>
  order.orderListId === NO_LIST ? [] : state.orders.filter((other) => other !== order && other.orderListId === order.orderListId && WORKING.has(other.status));

const execute = (order: AccountOrder, quantity: number, price: number): void => {
  for (const sibling of siblingsOf(order)) sibling.status = 'EXPIRED';
  const quote = round(quantity * price);
  if (order.side === 'BUY') {
    release(state.quote, quantity * buyLockPrice(order));
    state.quote.free = round(state.quote.free - quote);
    state.base.free = round(state.base.free + quantity);
  } else {
    state.base.locked = round(state.base.locked - quantity);
    state.quote.free = round(state.quote.free + quote);
  }
  const feeAsset = order.side === 'SELL' && state.feeAsset === 'BTC' && !state.areSalesChargedInTheCoinSold ? 'USDT' : state.feeAsset;
  const commission = { BTC: round(quantity * FEE_RATE), USDT: round(quote * FEE_RATE), BNB: round((quote * FEE_RATE) / BNB_PRICE) }[feeAsset];
  if (feeAsset === 'BTC') state.base.free = round(state.base.free - commission);
  if (feeAsset === 'USDT') state.quote.free = round(state.quote.free - commission);
  state.trades.push({
    symbol: SYMBOL, id: FIRST_TRADE_ID + state.trades.length, orderId: order.orderId, orderListId: order.orderListId, price: String(price), qty: String(quantity),
    quoteQty: String(quote), commission: String(commission), commissionAsset: feeAsset, time: TIME, isBuyer: order.side === 'BUY', isMaker: false, isBestMatch: true,
  });
  order.executedQty = round(order.executedQty + quantity);
  order.updatedAt = Date.now();
  order.status = quantityLeft(order) === 0 ? 'FILLED' : 'PARTIALLY_FILLED';
};

const addOrder = (request: NewOrder, orderListId = NO_LIST): AccountOrder => {
  const order: AccountOrder = {
    orderId: FIRST_ORDER_ID + state.orders.length,
    orderListId,
    clientOrderId: request.newClientOrderId ?? `order-${state.orders.length}`,
    side: request.side,
    type: request.type,
    status: 'NEW',
    price: Number(request.price ?? 0),
    stopPrice: Number(request.stopPrice ?? 0),
    origQty: Number(request.quantity),
    executedQty: 0,
    updatedAt: Date.now(),
  };
  state.orders.push(order);
  return order;
};

const triggersAtOnce = ({ side, type, stopPrice }: NewOrder): boolean => {
  const trigger = Number(stopPrice ?? 0);
  if (trigger === 0) return false;
  const waitsForADrop = type.startsWith('STOP_LOSS') === (side === 'SELL');
  return waitsForADrop ? state.marketPrice <= trigger : state.marketPrice >= trigger;
};

const place = (request: NewOrder): AccountOrder => {
  if (triggersAtOnce(request)) throw WOULD_TRIGGER;
  const quantity = Number(request.quantity);
  const lockPrice = Number(request.price ?? 0) || Number(request.stopPrice ?? 0) || state.marketPrice;
  if (request.side === 'BUY') lock(state.quote, quantity * lockPrice);
  else lock(state.base, quantity);
  const order = addOrder(request);
  const crosses = request.type === 'LIMIT' && (request.side === 'BUY' ? order.price >= state.marketPrice : order.price <= state.marketPrice);
  if (request.type === 'MARKET' || crosses) {
    const pieces = state.marketPieces.length > 0 ? state.marketPieces.splice(0) : [quantity];
    for (const piece of pieces) execute(order, piece, state.marketPrice);
  }
  return order;
};

const cancel = (order: AccountOrder): void => {
  if (!WORKING.has(order.status)) throw UNKNOWN_ORDER;
  const siblings = siblingsOf(order);
  endOrder(order, 'CANCELED');
  for (const sibling of siblings) endOrder(sibling, 'CANCELED');
};

class FakeSpotClient {
  setTimeOffset(): void {}

  async submitNewOrder(request: NewOrder) {
    receive('submitNewOrder');
    return answer('submitNewOrder', { ...rowOf(place(request)), transactTime: TIME });
  }

  async submitNewOrderList(request: NewOrderPair) {
    receive('submitNewOrderList');
    const legs = [
      { type: request.aboveType, price: request.abovePrice, stopPrice: request.aboveStopPrice, newClientOrderId: request.aboveClientOrderId },
      { type: request.belowType, price: request.belowPrice, stopPrice: request.belowStopPrice, newClientOrderId: request.belowClientOrderId },
    ].map((leg) => ({ ...leg, symbol: request.symbol, side: request.side, quantity: request.quantity }));
    if (legs.some(triggersAtOnce) || Number(request.abovePrice ?? Infinity) <= state.marketPrice) throw WOULD_TRIGGER;
    lock(state.base, Number(request.quantity));
    const orderListId = state.nextListId;
    state.nextListId += 1;
    const placed = legs.map((leg) => addOrder(leg, orderListId));
    return answer('submitNewOrderList', { orderListId, symbol: SYMBOL, listClientOrderId: request.listClientOrderId, orders: placed.map(rowOf), orderReports: placed.map(rowOf) });
  }

  async getOrder({ orderId, origClientOrderId }: { orderId?: number; origClientOrderId?: string }): Promise<SpotOrder> {
    receive('getOrder');
    const order = origClientOrderId ? state.orders.find(({ clientOrderId }) => clientOrderId === origClientOrderId) : findOrder(orderId ?? 0);
    if (!order) throw NO_SUCH_ORDER;
    return rowOf(order);
  }

  async getOpenOrders(): Promise<SpotOrder[]> {
    receive('getOpenOrders');
    return state.orders.filter(({ status }) => WORKING.has(status)).map(rowOf);
  }

  async getAccountTradeList({ orderId }: { orderId: number }): Promise<RawAccountTrade[]> {
    receive('getAccountTradeList');
    const trades = state.trades.filter((trade) => trade.orderId === orderId);
    if (state.tradeReadsWithoutTheLast === 0) return trades;
    state.tradeReadsWithoutTheLast -= 1;
    return trades.slice(0, -1);
  }

  async cancelOrder({ orderId }: { orderId: number }) {
    receive('cancelOrder');
    const order = findOrder(orderId);
    const ended = [order, ...siblingsOf(order)];
    cancel(order);
    const isAPair = order.orderListId !== NO_LIST;
    return answer('cancelOrder', isAPair ? { orderListId: order.orderListId, symbol: SYMBOL, orderReports: ended.map(rowOf) } : rowOf(order));
  }

  async getSymbolPriceTicker() {
    receive('getSymbolPriceTicker');
    return { symbol: SYMBOL, price: String(state.marketPrice) };
  }

  async getAccountInformation() {
    receive('getAccountInformation');
    return { balances: [{ asset: 'USDT', ...state.quote }, { asset: 'BTC', ...state.base }].map(({ asset, free, locked }) => ({ asset, free: String(free), locked: String(locked) })) };
  }

  async getKlines({ startTime }: { startTime: number }) {
    return [[startTime, '0', '0', '0', String(BNB_PRICE)]];
  }
}

export const fakeSpotAccount = {
  SYMBOL,
  FEE_RATE,
  Client: FakeSpotClient,
  reset: (): void => {
    state = freshState();
  },
  moveMarketTo: (price: number): void => {
    state.marketPrice = price;
  },
  chargeFeesIn: (asset: FeeAsset): void => {
    state.feeAsset = asset;
  },
  chargeEveryFeeInTheCoin: (): void => {
    state.feeAsset = 'BTC';
    state.areSalesChargedInTheCoinSold = true;
  },
  splitNextMarketOrderInto: (...pieces: number[]): void => {
    state.marketPieces = pieces;
  },
  hold: (quantity: number): void => {
    state.base.free = round(state.base.free + quantity);
  },
  refuseNext: (request: string, refusal: Refusal): void => {
    state.refusals.set(request, [...state.refusals.get(request) ?? [], refusal]);
  },
  letNextPass: (request: string): void => {
    state.refusals.set(request, [...state.refusals.get(request) ?? [], null]);
  },
  setUpdateTime: (orderId: string, updatedAt: number): void => {
    findOrder(orderId).updatedAt = updatedAt;
  },
  loseNextAnswerOf: (request: string, { failedLookups = 0 } = {}): void => {
    state.lostAnswers.set(request, failedLookups);
  },
  hideTheLastTradeFor: (reads: number): void => {
    state.tradeReadsWithoutTheLast = reads;
  },
  fill: (orderId: string, quantity: number, price: number): void => execute(findOrder(orderId), quantity, price),
  end: (orderId: string, status: 'CANCELED' | 'EXPIRED'): void => {
    const order = findOrder(orderId);
    if (status === 'CANCELED') cancel(order);
    else endOrder(order, status);
  },
  order: (orderId: string): AccountOrder => findOrder(orderId),
  lastOrderId: (): string => String(state.orders.at(-1)?.orderId),
  workingOrders: (): AccountOrder[] => state.orders.filter(({ status }) => WORKING.has(status)),
  baseBalance: (): Balance => state.base,
  quoteBalance: (): Balance => state.quote,
  requestsOf: (request: string): number => state.requests.filter((received) => received === request).length,
  reportOf: (orderId: string): SpotExecutionReport => {
    const { side, type, status, origQty, executedQty, orderListId } = findOrder(orderId);
    const isATrade = status === 'FILLED' || status === 'PARTIALLY_FILLED';
    return {
      e: 'executionReport', E: TIME, s: SYMBOL, S: side, o: type, i: Number(orderId), X: status, x: isATrade ? 'TRADE' : status, q: String(origQty), z: String(executedQty), g: orderListId,
    } as SpotExecutionReport;
  },
};

export const binanceSdkWithFakeSpotAccount = async (): Promise<Record<string, unknown>> => ({
  ...(await vi.importActual<typeof import('binance')>('binance')),
  MainClient: FakeSpotClient,
});
