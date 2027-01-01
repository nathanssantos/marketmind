import type { USDMClient } from 'binance';
import { generateFuturesClientOrderId } from '../../services/trading/submit-outcome-recovery';

type Side = 'BUY' | 'SELL';

interface BookOrder {
  id: string;
  symbol: string;
  side: Side;
  kind: 'regular' | 'conditional';
  type: string;
  quantity: string;
  clientId: string;
  reduceOnly: boolean;
  triggerPrice?: string;
}

interface CloseRequest {
  symbol: string;
  side: Side;
  quantity: string;
  reduceOnly: boolean;
  openOrdersThen: string[];
}

export type PositionRead = { accountRead: number } | { symbol: string };

type CloseAnswer = { fills: string } | { unconfirmed: true } | { refusedWith: Error };

const FIRST_ORDER_ID = 8_000_000_001;
export const EXIT_PRICE = '50500';
export const BALANCE_ON_EXCHANGE = '10004.2';
const STEP_DECIMALS = 3;
const FINAL_BY_EXECUTED = (executed: number, wanted: number): string => (executed >= wanted ? 'FILLED' : 'EXPIRED');

export const createFakeFuturesBook = () => {
  let nextId = FIRST_ORDER_ID;
  let openOrders: BookOrder[] = [];
  let endedOrders = new Map<string, { status: string; executedQty: string }>();
  let positions = new Map<string, number>();
  let closeRequests: CloseRequest[] = [];
  let closeAnswers = new Map<string, CloseAnswer[]>();
  let partlyFilledEntries = new Map<string, string>();
  let closingTrades: Array<Record<string, unknown>> = [];
  let openOrderReadFailure: Error | null = null;
  let accountPositionReadFailure: Error | null = null;
  let cancelFailures = new Map<string, Error>();
  let closeGate: Promise<void> | null = null;
  let entryGate: Promise<void> | null = null;
  let entryRequests = 0;
  let unreadableOrders = new Set<string>();
  let beforeCloseAnswer: (closeNumber: number) => Promise<void> | void = (_closeNumber) => undefined;
  let accountPositionReads = 0;
  let beforePositionAnswer: (read: PositionRead) => Promise<void> | void = (_read) => undefined;

  const newId = (): string => String(nextId++);
  const unknownOrder = () => Object.assign(new Error('Unknown order sent.'), { code: -2011 });

  const cancel = async (id: string): Promise<void> => {
    const failure = cancelFailures.get(id);
    if (failure) throw failure;
    if (!openOrders.some((order) => order.id === id)) throw unknownOrder();
    openOrders = openOrders.filter((order) => order.id !== id);
    endedOrders.set(id, { status: 'CANCELED', executedQty: partlyFilledEntries.get(id) ?? '0' });
  };

  const readOpen = (kind: BookOrder['kind'], symbol?: string): BookOrder[] => {
    if (openOrderReadFailure) throw openOrderReadFailure;
    return openOrders.filter((order) => order.kind === kind && (!symbol || order.symbol === symbol));
  };

  const readPositions = (symbol?: string): Array<[string, number]> => {
    if (accountPositionReadFailure && !symbol) throw accountPositionReadFailure;
    return [...positions].filter(([held, amount]) => amount !== 0 && (!symbol || symbol === held));
  };

  const openPosition = async (symbol: string, side: Side, quantity: number) => {
    entryRequests += 1;
    if (entryGate) await entryGate;
    const orderId = newId();
    positions.set(symbol, (positions.get(symbol) ?? 0) + (side === 'BUY' ? quantity : -quantity));
    const ended = { status: 'FILLED', executedQty: String(quantity) };
    endedOrders.set(orderId, ended);
    return { orderId: Number(orderId), symbol, side, type: 'MARKET', price: '0', avgPrice: '50000', origQty: String(quantity), reduceOnly: false, updateTime: 0, ...ended };
  };

  const place = (order: Omit<BookOrder, 'id' | 'clientId'>, issuedBy: 'app' | 'hand'): string => {
    const id = newId();
    openOrders = [...openOrders, { ...order, id, clientId: issuedBy === 'app' ? generateFuturesClientOrderId() : `web_${id}` }];
    return id;
  };

  const client = {
    cancelOrder: ({ orderId }: { orderId: number }) => cancel(String(orderId)),
    cancelAlgoOrder: ({ algoId }: { algoId: number }) => cancel(String(algoId)),
    cancelAllOpenOrders: async ({ symbol }: { symbol: string }) => {
      for (const order of openOrders.filter((open) => open.kind === 'regular' && open.symbol === symbol)) await cancel(order.id);
    },
    cancelAllAlgoOpenOrders: async ({ symbol }: { symbol: string }) => {
      for (const order of openOrders.filter((open) => open.kind === 'conditional' && open.symbol === symbol)) await cancel(order.id);
    },
    getAllOpenOrders: async (params?: { symbol?: string }) => readOpen('regular', params?.symbol).map((order) => ({
      orderId: Number(order.id), symbol: order.symbol, status: partlyFilledEntries.has(order.id) ? 'PARTIALLY_FILLED' : 'NEW', clientOrderId: order.clientId, price: '49000', avgPrice: '0',
      origQty: order.quantity, executedQty: partlyFilledEntries.get(order.id) ?? '0', cumQuote: '0', timeInForce: 'GTC', type: order.type, reduceOnly: order.reduceOnly, closePosition: false,
      side: order.side, positionSide: 'BOTH', stopPrice: '0', workingType: 'CONTRACT_PRICE', priceProtect: false, origType: order.type, updateTime: 0, time: 0,
    })),
    getOpenAlgoOrders: async (params?: { symbol?: string }) => readOpen('conditional', params?.symbol).map((order) => ({
      algoId: Number(order.id), clientAlgoId: order.clientId, symbol: order.symbol, side: order.side, positionSide: 'BOTH', orderType: order.type,
      quantity: order.quantity, triggerPrice: order.triggerPrice, algoStatus: 'NEW', reduceOnly: order.reduceOnly, closePosition: false, createTime: 0, updateTime: 0,
    })),
    submitNewOrder: async ({ symbol, side, quantity, reduceOnly }: { symbol: string; side: Side; quantity: number; reduceOnly?: string }) => {
      const wanted = Number(quantity);
      if (reduceOnly !== 'true') return openPosition(symbol, side, wanted);
      closeRequests = [...closeRequests, { symbol, side, quantity: String(quantity), reduceOnly: reduceOnly === 'true', openOrdersThen: openOrders.map((order) => order.id) }];
      if (closeGate) await closeGate;
      await beforeCloseAnswer(closeRequests.length);
      const [answer = { fills: String(wanted) }, ...later] = closeAnswers.get(symbol) ?? [];
      closeAnswers.set(symbol, later);
      if ('refusedWith' in answer) throw answer.refusedWith;
      const orderId = newId();
      const order = { orderId: Number(orderId), symbol, clientOrderId: generateFuturesClientOrderId(), price: '0', origQty: String(quantity), type: 'MARKET', side, reduceOnly: true, updateTime: 0 };
      if ('unconfirmed' in answer) {
        endedOrders.set(orderId, { status: 'NEW', executedQty: '0' });
        return { ...order, status: 'NEW', avgPrice: '0', executedQty: '0' };
      }
      const executed = Number(answer.fills);
      const signed = side === 'SELL' ? -executed : executed;
      positions.set(symbol, Number(((positions.get(symbol) ?? 0) + signed).toFixed(STEP_DECIMALS)));
      const ended = { status: FINAL_BY_EXECUTED(executed, wanted), executedQty: String(executed) };
      endedOrders.set(orderId, ended);
      closingTrades = [...closingTrades, { symbol, orderId: Number(orderId), side, price: EXIT_PRICE, qty: String(executed), realizedPnl: '1', commission: '0.1', commissionAsset: 'USDT', time: Date.now() }];
      return { ...order, ...ended, avgPrice: EXIT_PRICE };
    },
    getOrder: async ({ orderId, symbol }: { orderId: number; symbol: string }) => {
      if (unreadableOrders.has(String(orderId))) throw new Error('Order not readable');
      const ended = endedOrders.get(String(orderId));
      if (ended) return { orderId, symbol, origQty: '0.01', ...ended, avgPrice: EXIT_PRICE, updateTime: 0 };
      const open = openOrders.find((order) => order.id === String(orderId));
      if (!open) throw Object.assign(new Error('Order does not exist.'), { code: -2013 });
      return { orderId, symbol, origQty: open.quantity, status: 'NEW', executedQty: partlyFilledEntries.get(open.id) ?? '0', avgPrice: '49000', updateTime: 0 };
    },
    getAlgoOrder: async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus: endedOrders.get(String(algoId))?.status ?? 'NEW', actualOrderId: '', updateTime: Date.now() }),
    getAccountTrades: async ({ symbol }: { symbol: string }) => closingTrades.filter((trade) => trade['symbol'] === symbol),
    getPositionsV3: async (params?: { symbol?: string }) => {
      if (!params?.symbol) accountPositionReads += 1;
      await beforePositionAnswer(params?.symbol ? { symbol: params.symbol } : { accountRead: accountPositionReads });
      return readPositions(params?.symbol).map(([symbol, amount]) => ({
        symbol, positionSide: 'BOTH', positionAmt: String(amount), entryPrice: '50000', breakEvenPrice: '50000', markPrice: EXIT_PRICE, unRealizedProfit: '0',
        liquidationPrice: '0', isolatedMargin: '0', notional: '0', isolatedWallet: '0', updateTime: 0,
      }));
    },
    submitNewAlgoOrder: async ({ symbol, side, type, quantity, triggerPrice }: { symbol: string; side: Side; type: string; quantity: string; triggerPrice: string }) => {
      const algoId = place({ symbol, side, kind: 'conditional', type, quantity: String(quantity), reduceOnly: true, triggerPrice: String(triggerPrice) }, 'app');
      return { algoId: Number(algoId), clientAlgoId: '', symbol, side, orderType: type, quantity, triggerPrice, algoStatus: 'NEW', reduceOnly: true };
    },
    setMarginType: async () => ({}),
    setLeverage: async ({ symbol, leverage }: { symbol: string; leverage: number }) => ({ symbol, leverage, maxNotionalValue: '1000000' }),
    getFuturesSymbolConfig: async () => [],
    getAccountInformationV3: async () => ({ totalWalletBalance: BALANCE_ON_EXCHANGE, availableBalance: BALANCE_ON_EXCHANGE, positions: [], assets: [] }),
  };

  return {
    client: client as unknown as USDMClient,
    hold: (symbol: string, amount: string) => positions.set(symbol, Number(amount)),
    placeEntry: (symbol: string, side: Side, kind: BookOrder['kind'], issuedBy: 'app' | 'hand' = 'hand') =>
      place({ symbol, side, kind, type: kind === 'regular' ? 'LIMIT' : 'STOP_MARKET', quantity: '0.01', reduceOnly: false, triggerPrice: '51000' }, issuedBy),
    placeProtection: (symbol: string, side: Side, type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', issuedBy: 'app' | 'hand' = 'app') =>
      place({ symbol, side, kind: 'conditional', type, quantity: '0.01', reduceOnly: true, triggerPrice: type === 'STOP_MARKET' ? '48000' : '54000' }, issuedBy),
    openOrderIds: () => openOrders.map((order) => order.id),
    amountOn: (symbol: string) => positions.get(symbol) ?? 0,
    closeRequests: () => closeRequests,
    answerClosesOf: (symbol: string, ...answers: CloseAnswer[]) => closeAnswers.set(symbol, answers),
    fillPartOfEntry: (id: string, quantity: string) => partlyFilledEntries.set(id, quantity),
    failOpenOrderReads: (error: Error | null) => { openOrderReadFailure = error; },
    failAccountPositionReads: (error: Error) => { accountPositionReadFailure = error; },
    failReadOf: (id: string) => unreadableOrders.add(id),
    beforeEachClose: (action: (closeNumber: number) => Promise<void> | void) => { beforeCloseAnswer = action; },
    beforeEachPositionRead: (action: (read: PositionRead) => Promise<void> | void) => { beforePositionAnswer = action; },
    failCancelOf: (id: string, error: Error) => cancelFailures.set(id, error),
    recordExitOf: (symbol: string) => {
      closingTrades = [...closingTrades, { symbol, orderId: Number(newId()), side: 'SELL', price: EXIT_PRICE, qty: '0.01', realizedPnl: '5', commission: '0.1', commissionAsset: 'USDT', time: Date.now() }];
    },
    entryRequests: () => entryRequests,
    holdEntries: () => {
      let release: () => void = () => undefined;
      entryGate = new Promise((resolve) => { release = resolve; });
      return () => { entryGate = null; release(); };
    },
    holdCloses: () => {
      let release: () => void = () => undefined;
      closeGate = new Promise((resolve) => { release = resolve; });
      return () => { closeGate = null; release(); };
    },
    reset: () => {
      openOrders = [];
      endedOrders = new Map();
      positions = new Map();
      closeRequests = [];
      closeAnswers = new Map();
      partlyFilledEntries = new Map();
      closingTrades = [];
      openOrderReadFailure = null;
      accountPositionReadFailure = null;
      cancelFailures = new Map();
      closeGate = null;
      entryGate = null;
      entryRequests = 0;
      unreadableOrders = new Set();
      beforeCloseAnswer = () => undefined;
      accountPositionReads = 0;
      beforePositionAnswer = () => undefined;
    },
  };
};
