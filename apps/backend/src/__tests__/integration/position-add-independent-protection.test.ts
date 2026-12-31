import { USDMClient, type WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RISK_ALERT_TYPES } from '../../constants';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { binanceFuturesUserStreamService, BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { encryptApiKey } from '../../services/account/encryption';
import { priceCache } from '../../services/market-data/price-cache';
import { checkPaperPendingOrders } from '../../services/trading/paper-order-engine';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => {
  const FIRST_ORDER_ID = 9001;
  const FIRST_ALGO_ID = 7001;
  const EXCHANGE_TIME = 1_700_000_000_000;
  const MARK_PRICE = 50_000;
  const FILL_COMMISSION = '0.05';
  const QUANTITY_DECIMALS = 8;

  interface OrderRequest {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: string;
    quantity?: number;
    price?: number;
    newClientOrderId?: string;
  }

  interface AlgoRequest {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: string;
    quantity?: string;
    triggerPrice?: string;
    reduceOnly?: string;
    clientAlgoId?: string;
  }

  interface ExchangeOrder {
    orderId: number;
    clientOrderId: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    type: string;
    origType: string;
    status: string;
    price: string;
    avgPrice: string;
    origQty: string;
    executedQty: string;
    cumQuote: string;
    timeInForce: string;
    reduceOnly: boolean;
    closePosition: boolean;
    positionSide: string;
    stopPrice: string;
    workingType: string;
    priceProtect: boolean;
    time: number;
    updateTime: number;
  }

  interface ExchangeAlgoOrder {
    algoId: number;
    clientAlgoId: string;
    algoType: string;
    orderType: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    positionSide: string;
    quantity: string;
    triggerPrice?: string;
    algoStatus: string;
    reduceOnly: boolean;
    closePosition: boolean;
    createTime: number;
    updateTime: number;
  }

  const state = {
    rejectsEntryOrders: false,
    refusedProtectionTypes: new Set<string>(),
    positionQuantity: 0,
    orders: [] as ExchangeOrder[],
    algoOrders: [] as ExchangeAlgoOrder[],
  };

  const reset = (): void => {
    state.rejectsEntryOrders = false;
    state.refusedProtectionTypes = new Set<string>();
    state.positionQuantity = 0;
    state.orders = [];
    state.algoOrders = [];
  };

  const rejection = (code: number, msg: string): { code: number; message: string; body: { code: number; msg: string } } => ({
    code,
    message: msg,
    body: { code, msg },
  });

  const growPosition = (quantity: string): void => {
    state.positionQuantity = Number((state.positionQuantity + parseFloat(quantity)).toFixed(QUANTITY_DECIMALS));
  };

  const submitNewOrder = async (request: OrderRequest): Promise<ExchangeOrder> => {
    if (state.rejectsEntryOrders) throw rejection(-2019, 'Margin is insufficient.');

    const isMarket = request.type === 'MARKET';
    const quantity = String(request.quantity ?? 0);
    const order: ExchangeOrder = {
      orderId: FIRST_ORDER_ID + state.orders.length,
      clientOrderId: request.newClientOrderId ?? `client-order-${state.orders.length}`,
      symbol: request.symbol,
      side: request.side,
      type: request.type,
      origType: request.type,
      status: isMarket ? 'FILLED' : 'NEW',
      price: isMarket ? '0' : String(request.price ?? 0),
      avgPrice: isMarket ? String(MARK_PRICE) : '0',
      origQty: quantity,
      executedQty: isMarket ? quantity : '0',
      cumQuote: '0',
      timeInForce: 'GTC',
      reduceOnly: false,
      closePosition: false,
      positionSide: 'BOTH',
      stopPrice: '0',
      workingType: 'CONTRACT_PRICE',
      priceProtect: false,
      time: EXCHANGE_TIME,
      updateTime: EXCHANGE_TIME,
    };
    state.orders.push(order);
    if (isMarket) growPosition(quantity);
    return order;
  };

  const fillRestingOrder = (): ExchangeOrder => {
    const order = state.orders.find((candidate) => candidate.status === 'NEW');
    if (!order) throw new Error('No resting order on the fake exchange');
    order.status = 'FILLED';
    order.executedQty = order.origQty;
    order.avgPrice = order.price;
    growPosition(order.origQty);
    return order;
  };

  const getOrder = async (query: { symbol: string; origClientOrderId?: string; orderId?: number }): Promise<ExchangeOrder> => {
    const order = state.orders.find(
      (candidate) => candidate.symbol === query.symbol
        && (candidate.clientOrderId === query.origClientOrderId || candidate.orderId === query.orderId),
    );
    if (!order) throw rejection(-2013, 'Order does not exist.');
    return order;
  };

  const getAccountTrades = async (query: { symbol: string; orderId?: number }) =>
    state.orders
      .filter((order) => order.symbol === query.symbol && order.orderId === query.orderId && order.status === 'FILLED')
      .map((order) => ({
        symbol: order.symbol,
        id: order.orderId,
        orderId: order.orderId,
        side: order.side,
        price: order.avgPrice,
        qty: order.executedQty,
        realizedPnl: '0',
        quoteQty: '0',
        commission: FILL_COMMISSION,
        commissionAsset: 'USDT',
        time: EXCHANGE_TIME,
        buyer: order.side === 'BUY',
        maker: false,
      }));

  const getPositionsV3 = async (query: { symbol: string }) => [{
    symbol: query.symbol,
    positionSide: 'BOTH',
    positionAmt: String(state.positionQuantity),
    entryPrice: String(MARK_PRICE),
    breakEvenPrice: String(MARK_PRICE),
    markPrice: String(MARK_PRICE),
    unRealizedProfit: '0',
    liquidationPrice: '45000',
    isolatedMargin: '0',
    notional: '0',
    isolatedWallet: '0',
    updateTime: EXCHANGE_TIME,
  }];

  const submitNewAlgoOrder = async (request: AlgoRequest): Promise<ExchangeAlgoOrder> => {
    const reduceOnly = request.reduceOnly === 'true';
    if (reduceOnly && state.refusedProtectionTypes.has(request.type)) throw rejection(-2021, 'Order would immediately trigger.');

    const algoOrder: ExchangeAlgoOrder = {
      algoId: FIRST_ALGO_ID + state.algoOrders.length,
      clientAlgoId: request.clientAlgoId ?? `client-algo-${state.algoOrders.length}`,
      algoType: 'CONDITIONAL',
      orderType: request.type,
      symbol: request.symbol,
      side: request.side,
      positionSide: 'BOTH',
      quantity: String(request.quantity ?? '0'),
      triggerPrice: request.triggerPrice,
      algoStatus: 'NEW',
      reduceOnly,
      closePosition: false,
      createTime: EXCHANGE_TIME,
      updateTime: EXCHANGE_TIME,
    };
    state.algoOrders.push(algoOrder);
    return algoOrder;
  };

  const triggerEntryAlgo = (): ExchangeAlgoOrder => {
    const entryAlgo = state.algoOrders.find((candidate) => !candidate.reduceOnly && candidate.algoStatus === 'NEW');
    if (!entryAlgo) throw new Error('No conditional entry on the fake exchange');
    entryAlgo.algoStatus = 'FINISHED';
    growPosition(entryAlgo.quantity);
    return entryAlgo;
  };

  const getAlgoOrder = async (query: { algoId?: number; clientAlgoId?: string }): Promise<ExchangeAlgoOrder> => {
    const algoOrder = state.algoOrders.find(
      (candidate) => candidate.clientAlgoId === query.clientAlgoId || candidate.algoId === query.algoId,
    );
    if (!algoOrder) throw rejection(-2013, 'Order does not exist.');
    return algoOrder;
  };

  return {
    state,
    reset,
    submitNewOrder,
    fillRestingOrder,
    getOrder,
    getAccountTrades,
    getPositionsV3,
    submitNewAlgoOrder,
    triggerEntryAlgo,
    getAlgoOrder,
    MARK_PRICE,
    EXCHANGE_TIME,
  };
});

const mockEmitRiskAlert = vi.fn();

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class FakeBinanceClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
    async setMarginType() { return { code: 200, msg: 'success' }; }
    async getFuturesSymbolConfig() { return [{ symbol: 'BTCUSDT', marginType: 'CROSSED', leverage: '10' }]; }
    async getMarkPrice() { return { symbol: 'BTCUSDT', markPrice: String(exchange.MARK_PRICE) }; }
    async getAccountInformationV3() { return { positions: [] }; }
    getPositionsV3 = exchange.getPositionsV3;
    submitNewOrder = exchange.submitNewOrder;
    getOrder = exchange.getOrder;
    getAccountTrades = exchange.getAccountTrades;
    submitNewAlgoOrder = exchange.submitNewAlgoOrder;
    getAlgoOrder = exchange.getAlgoOrder;
  }
  return { ...actual, USDMClient: FakeBinanceClient, MainClient: FakeBinanceClient };
});

vi.mock('../../services/auto-trading/min-notional-filter', async () => {
  const actual = await vi.importActual<typeof import('../../services/auto-trading/min-notional-filter')>('../../services/auto-trading/min-notional-filter');
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return { ...actual, getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }) };
});

vi.mock('../../services/websocket', async () => {
  const actual = await vi.importActual<typeof import('../../services/websocket')>('../../services/websocket');
  const ignoreEmission = (): void => {};
  const isEmitter = (property: string | symbol): boolean => typeof property === 'string' && property.startsWith('emit');
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitRiskAlert') return mockEmitRiskAlert;
      return isEmitter(property) ? ignoreEmission : undefined;
    },
  });
  return { ...actual, getWebSocketService: () => webSocketService };
});

const SYMBOL = 'BTCUSDT';
const LEVERAGE = 10;
const POSITION_QUANTITY = '0.01';
const ADD_QUANTITY = '0.005';
const QUANTITY_AFTER_ADD = 0.015;
const POSITION_STOP_LOSS = '49000';
const POSITION_TAKE_PROFIT = '52000';
const TICKET_STOP_LOSS = '49500';
const TICKET_TAKE_PROFIT = '53000';
const LIMIT_ADD_PRICE = '49800';
const PRICE_BELOW_THE_LIMIT_ADD = 49_700;
const STOP_ADD_TRIGGER_PRICE = '50200';
const PRICE_ABOVE_THE_STOP_ADD = 50_300;
const MARKET_ORDER_OF_THE_TRIGGERED_ADD = 912345678901;
const PROTECTION_OF_THE_POSITION = [
  ['STOP_MARKET', 49_000, 0.01],
  ['TAKE_PROFIT_MARKET', 52_000, 0.01],
];
const STOP_OF_THE_ADD = ['STOP_MARKET', 49_500, 0.005];
const TARGET_OF_THE_ADD = ['TAKE_PROFIT_MARKET', 53_000, 0.005];
const STOP_NOT_PLACED = /^Stop loss was not placed/;
const REPORTS_HANDLED_AT_THE_SAME_TIME = 2;

type ProtectionMode = 'OCO' | 'INDEPENDENT';
type AddOrderType = 'MARKET' | 'LIMIT' | 'STOP_MARKET';

interface TicketProtection {
  stopLoss?: string;
  takeProfit?: string;
  protectionMode?: ProtectionMode;
}

const ADD_PRICE_BY_ORDER_TYPE: Record<AddOrderType, { price?: string; stopPrice?: string }> = {
  MARKET: {},
  LIMIT: { price: LIMIT_ADD_PRICE },
  STOP_MARKET: { stopPrice: STOP_ADD_TRIGGER_PRICE },
};

const PAPER_PRICE_THAT_FILLS: Record<AddOrderType, number> = {
  MARKET: exchange.MARK_PRICE,
  LIMIT: PRICE_BELOW_THE_LIMIT_ADD,
  STOP_MARKET: PRICE_ABOVE_THE_STOP_ADD,
};

const ADD_ORDER_TYPES: AddOrderType[] = ['MARKET', 'LIMIT', 'STOP_MARKET'];
const ADD_ORDER_TYPES_FILLED_ON_THE_STREAM: AddOrderType[] = ['LIMIT', 'STOP_MARKET'];

const levelsOf = (position: { stopLoss: string | null; takeProfit: string | null }) => ({
  stopLoss: position.stopLoss ? parseFloat(position.stopLoss) : null,
  takeProfit: position.takeProfit ? parseFloat(position.takeProfit) : null,
});

const setPaperMarketPrice = (price: number): void => {
  priceCache.updateFromWebSocket(SYMBOL, 'FUTURES', price);
};

const setupPaperWallet = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const caller = createAuthenticatedCaller(user, session);
  const database = getTestDatabase();

  const openPosition = () =>
    caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'MARKET', quantity: POSITION_QUANTITY,
      stopLoss: POSITION_STOP_LOSS, takeProfit: POSITION_TAKE_PROFIT,
    });

  const add = async (orderType: AddOrderType, protection: TicketProtection): Promise<void> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: orderType, quantity: ADD_QUANTITY,
      ...ADD_PRICE_BY_ORDER_TYPE[orderType], ...protection,
    });
    setPaperMarketPrice(PAPER_PRICE_THAT_FILLS[orderType]);
    await checkPaperPendingOrders();
  };

  const openPositions = async () => {
    const rows = await database.select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    return rows.filter((row) => row.status === 'open');
  };

  const workingReduceOnlyOrders = async () => {
    const rows = await database.select().from(orders).where(eq(orders.walletId, wallet.id));
    return rows
      .filter((row) => row.status === 'NEW' && row.reduceOnly)
      .sort((first, second) => first.type.localeCompare(second.type))
      .map((row) => [row.type, parseFloat(row.price ?? '0'), parseFloat(row.origQty ?? '0')]);
  };

  return { openPosition, add, openPositions, workingReduceOnlyOrders };
};

const setupLiveWallet = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: encryptApiKey('live-api-key'),
    apiSecret: encryptApiKey('live-api-secret'),
  });
  return { wallet, caller: createAuthenticatedCaller(user, session) };
};

const openLivePositionWithItsOwnStopAndTarget = async (wallet: Wallet): Promise<string> => {
  const stop = await exchange.submitNewAlgoOrder({
    symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', quantity: POSITION_QUANTITY, triggerPrice: POSITION_STOP_LOSS, reduceOnly: 'true',
  });
  const target = await exchange.submitNewAlgoOrder({
    symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', quantity: POSITION_QUANTITY, triggerPrice: POSITION_TAKE_PROFIT, reduceOnly: 'true',
  });
  exchange.state.positionQuantity = parseFloat(POSITION_QUANTITY);

  const positionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: positionId,
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: String(exchange.MARK_PRICE),
    quantity: POSITION_QUANTITY,
    openedAt: new Date(exchange.EXCHANGE_TIME),
    status: 'open',
    entryOrderType: 'MARKET',
    marketType: 'FUTURES',
    leverage: LEVERAGE,
    stopLoss: POSITION_STOP_LOSS,
    takeProfit: POSITION_TAKE_PROFIT,
    stopLossAlgoId: String(stop.algoId),
    stopLossIsAlgo: true,
    takeProfitAlgoId: String(target.algoId),
    takeProfitIsAlgo: true,
  });
  return positionId;
};

const readPosition = async (positionId: string) => {
  const [position] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, positionId));
  if (!position) throw new Error(`Position ${positionId} not found`);
  return position;
};

const executionsWaitingToFill = async (walletId: string) => {
  const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));
  return rows.filter((row) => row.status === 'pending');
};

const reduceOnlyOrdersOnTheExchange = () =>
  exchange.state.algoOrders
    .filter((order) => order.reduceOnly)
    .map((order) => [order.orderType, parseFloat(order.triggerPrice ?? '0'), parseFloat(order.quantity)]);

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const limitAddFilled = (): FuturesOrderUpdate => {
  const order = exchange.fillRestingOrder();
  return {
    e: 'ORDER_TRADE_UPDATE',
    E: exchange.EXCHANGE_TIME,
    T: exchange.EXCHANGE_TIME,
    o: {
      s: order.symbol,
      c: order.clientOrderId,
      S: order.side,
      o: 'LIMIT',
      f: 'GTC',
      q: order.origQty,
      p: order.price,
      ap: order.avgPrice,
      sp: '0',
      x: 'TRADE',
      X: 'FILLED',
      i: order.orderId,
      l: order.executedQty,
      z: order.executedQty,
      L: order.avgPrice,
      n: '0.05',
      N: 'USDT',
      T: exchange.EXCHANGE_TIME,
      t: 1,
      rp: '0',
      ps: 'BOTH',
    },
  } as unknown as FuturesOrderUpdate;
};

const stopAddTriggered = (): FuturesAlgoOrderUpdate => {
  const entryAlgo = exchange.triggerEntryAlgo();
  return {
    e: 'ALGO_UPDATE',
    E: exchange.EXCHANGE_TIME,
    T: exchange.EXCHANGE_TIME,
    o: {
      aid: entryAlgo.algoId,
      caid: entryAlgo.clientAlgoId,
      at: 'CONDITIONAL',
      s: entryAlgo.symbol,
      S: entryAlgo.side,
      o: 'STOP_MARKET',
      ps: 'BOTH',
      f: 'GTC',
      q: entryAlgo.quantity,
      X: 'TRIGGERED',
      ai: String(MARKET_ORDER_OF_THE_TRIGGERED_ADD),
      ap: '0',
      aq: entryAlgo.quantity,
      tp: entryAlgo.triggerPrice ?? STOP_ADD_TRIGGER_PRICE,
      p: '0',
      wt: 'CONTRACT_PRICE',
      R: false,
      cp: false,
      pP: false,
    },
  } as FuturesAlgoOrderUpdate;
};

describe('an add to an open futures position with SL/TP from the ticket and the OCO switch off', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    mockEmitRiskAlert.mockClear();
    setPaperMarketPrice(exchange.MARK_PRICE);
  });

  describe.each(ADD_ORDER_TYPES)('on a paper wallet, a %s add', (orderType) => {
    it('places a separate stop and target for the quantity of the add and leaves the levels of the position alone', async () => {
      const paper = await setupPaperWallet();
      await paper.openPosition();

      await paper.add(orderType, { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' });

      const [position, ...otherPositions] = await paper.openPositions();
      expect(otherPositions).toHaveLength(0);
      expect(parseFloat(position!.quantity)).toBeCloseTo(QUANTITY_AFTER_ADD, 8);
      expect(levelsOf(position!)).toEqual({ stopLoss: 49_000, takeProfit: 52_000 });
      expect(await paper.workingReduceOnlyOrders()).toEqual([STOP_OF_THE_ADD, TARGET_OF_THE_ADD]);
    });

    it('places only the leg filled in the ticket', async () => {
      const paper = await setupPaperWallet();
      await paper.openPosition();

      await paper.add(orderType, { takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' });

      expect(await paper.workingReduceOnlyOrders()).toEqual([TARGET_OF_THE_ADD]);
    });
  });

  describe('on a live wallet', () => {
    let stream: BinanceFuturesUserStreamService;

    beforeEach(() => {
      stream = new BinanceFuturesUserStreamService();
      vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => {});
      vi.spyOn(binanceFuturesUserStreamService, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => {});
    });

    afterEach(() => {
      stream.stop();
    });

    const setupLivePosition = async () => {
      const { wallet, caller } = await setupLiveWallet();
      const positionId = await openLivePositionWithItsOwnStopAndTarget(wallet);
      stream.connections.set(wallet.id, {
        wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
        apiClient: new USDMClient(),
      });

      const submitAdd = (orderType: AddOrderType, protection: TicketProtection) =>
        caller.trading.createOrder({
          walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: orderType, quantity: ADD_QUANTITY, referencePrice: exchange.MARK_PRICE,
          ...ADD_PRICE_BY_ORDER_TYPE[orderType], ...protection,
        });

      const deliverFillToUserStream: Record<AddOrderType, () => Promise<void>> = {
        MARKET: async () => {},
        LIMIT: () => handleOrderUpdate(stream, wallet.id, limitAddFilled()),
        STOP_MARKET: () => handleAlgoOrderUpdate(stream, wallet.id, stopAddTriggered()),
      };

      const add = async (orderType: AddOrderType, protection: TicketProtection) => {
        const answer = await submitAdd(orderType, protection);
        await deliverFillToUserStream[orderType]();
        return answer;
      };

      return { wallet, positionId, submitAdd, add };
    };

    const expectThePositionToKeepItsOwnStopAndTarget = async (positionId: string): Promise<void> => {
      const position = await readPosition(positionId);
      const [positionStop, positionTarget] = exchange.state.algoOrders;
      expect(levelsOf(position)).toEqual({ stopLoss: 49_000, takeProfit: 52_000 });
      expect(position).toMatchObject({
        status: 'open',
        stopLossAlgoId: String(positionStop!.algoId),
        takeProfitAlgoId: String(positionTarget!.algoId),
      });
    };

    describe.each(ADD_ORDER_TYPES)('a %s add', (orderType) => {
      it('places a separate stop and target for the quantity of the add and leaves the protection of the position alone', async () => {
        const live = await setupLivePosition();

        await live.add(orderType, { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' });

        expect(reduceOnlyOrdersOnTheExchange()).toEqual([...PROTECTION_OF_THE_POSITION, STOP_OF_THE_ADD, TARGET_OF_THE_ADD]);
        await expectThePositionToKeepItsOwnStopAndTarget(live.positionId);
        expect(await executionsWaitingToFill(live.wallet.id)).toHaveLength(0);
        expect(mockEmitRiskAlert).not.toHaveBeenCalled();
      });

      it('places only the leg filled in the ticket', async () => {
        const live = await setupLivePosition();

        await live.add(orderType, { takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' });

        expect(reduceOnlyOrdersOnTheExchange()).toEqual([...PROTECTION_OF_THE_POSITION, TARGET_OF_THE_ADD]);
      });

      it('places no separate orders when the OCO switch is on', async () => {
        const live = await setupLivePosition();

        await live.add(orderType, { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'OCO' });

        expect(reduceOnlyOrdersOnTheExchange()).toEqual(PROTECTION_OF_THE_POSITION);
      });
    });

    it('returns the stop the exchange refused to the ticket of a MARKET add, places the target and raises no alert', async () => {
      const live = await setupLivePosition();
      exchange.state.refusedProtectionTypes.add('STOP_MARKET');

      const answer = await live.add('MARKET', { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' });

      expect(answer.protectionErrors).toEqual([expect.stringMatching(STOP_NOT_PLACED)]);
      expect(reduceOnlyOrdersOnTheExchange()).toEqual([...PROTECTION_OF_THE_POSITION, TARGET_OF_THE_ADD]);
      expect(mockEmitRiskAlert).not.toHaveBeenCalled();
    });

    it.each(ADD_ORDER_TYPES_FILLED_ON_THE_STREAM)('raises the entry protection alert for the stop the exchange refused on a %s add and places the target', async (orderType) => {
      const live = await setupLivePosition();
      exchange.state.refusedProtectionTypes.add('STOP_MARKET');

      await live.add(orderType, { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' });

      expect(mockEmitRiskAlert).toHaveBeenCalledTimes(1);
      expect(mockEmitRiskAlert).toHaveBeenCalledWith(live.wallet.id, expect.objectContaining({
        type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
        positionId: live.positionId,
        symbol: SYMBOL,
        message: expect.stringMatching(STOP_NOT_PLACED),
      }));
      expect(reduceOnlyOrdersOnTheExchange()).toEqual([...PROTECTION_OF_THE_POSITION, TARGET_OF_THE_ADD]);
    });

    it('places nothing when the exchange rejects the MARKET add', async () => {
      const live = await setupLivePosition();
      exchange.state.rejectsEntryOrders = true;

      await expect(
        live.submitAdd('MARKET', { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' }),
      ).rejects.toThrow('Margin is insufficient.');

      expect(reduceOnlyOrdersOnTheExchange()).toEqual(PROTECTION_OF_THE_POSITION);
      await expectThePositionToKeepItsOwnStopAndTarget(live.positionId);
    });

    it('places the stop and the target of a STOP add once when its triggered report is handled twice at the same time', async () => {
      const live = await setupLivePosition();
      await live.submitAdd('STOP_MARKET', { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT, protectionMode: 'INDEPENDENT' });
      const triggered = stopAddTriggered();
      const bothReportsReachedTheLock = createDeferred();
      const lockOfTheStream = stream.withPyramidLock.bind(stream);
      let reportsAtTheLock = 0;
      vi.spyOn(stream, 'withPyramidLock').mockImplementation(async (walletId, symbol, work) => {
        reportsAtTheLock += 1;
        if (reportsAtTheLock === REPORTS_HANDLED_AT_THE_SAME_TIME) bothReportsReachedTheLock.resolve();
        await bothReportsReachedTheLock.promise;
        return lockOfTheStream(walletId, symbol, work);
      });

      await Promise.all([
        handleAlgoOrderUpdate(stream, live.wallet.id, triggered),
        handleAlgoOrderUpdate(stream, live.wallet.id, triggered),
      ]);

      expect(reduceOnlyOrdersOnTheExchange()).toEqual([...PROTECTION_OF_THE_POSITION, STOP_OF_THE_ADD, TARGET_OF_THE_ADD]);
    });
  });
});
