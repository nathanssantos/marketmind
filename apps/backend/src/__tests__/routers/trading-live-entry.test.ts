import { TRPCError } from '@trpc/server';
import { USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type User, type Wallet, type sessions } from '../../db/schema';
import { binanceApiCache } from '../../services/binance/binance-api-cache';
import { encryptApiKey } from '../../services/account/encryption';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesOrderUpdate, UserStreamContext } from '../../services/user-stream/types';
import { createFuturesOrderUpdateEvent } from '../helpers/binance-mock';
import { createAuthenticatedCaller, createTestCaller } from '../helpers/test-caller';
import { createAuthenticatedContext } from '../helpers/test-context';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => {
  const CLIENT_ID_PATTERN = /^[.A-Z:/a-z0-9_-]{1,36}$/;
  const SDK_GENERATED_ID_PREFIX = 'x-15PC4ZJy';
  const FIRST_ORDER_ID = 9001;
  const FIRST_ALGO_ID = 7001;
  const FIRST_TRADE_ID = 5001;
  const EXCHANGE_TIME = 1_700_000_000_000;
  const DEFAULT_MARKET_FILLS = [
    { price: 50_100, share: 0.5, commission: '0.10020000' },
    { price: 50_140, share: 0.5, commission: '0.10028000' },
  ];

  type SubmitOutcome = 'ANSWERED' | 'ACCEPTED_BUT_ANSWER_LOST' | 'NEVER_REACHED_EXCHANGE' | 'REJECTED';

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

  interface ExchangeTrade {
    symbol: string;
    id: number;
    orderId: number;
    side: 'BUY' | 'SELL';
    price: string;
    qty: string;
    realizedPnl: string;
    quoteQty: string;
    commission: string;
    commissionAsset: string;
    time: number;
    buyer: boolean;
    maker: boolean;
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
    orderOutcome: 'ANSWERED' as SubmitOutcome,
    algoOutcome: 'ANSWERED' as SubmitOutcome,
    algoStatusOnLookup: 'NEW',
    lostAnswerError: (): Error => Object.assign(new Error('timeout of 300000ms exceeded'), { code: 'ECONNABORTED', request: {} }),
    marketFills: DEFAULT_MARKET_FILLS,
    answerCarriesAveragePrice: true,
    emptyFillReads: 0,
    fillReads: 0,
    beforeFillsAreRead: async (): Promise<void> => {},
    beforeOrderIsAnswered: async (): Promise<void> => {},
    orders: [] as ExchangeOrder[],
    trades: [] as ExchangeTrade[],
    algoOrders: [] as ExchangeAlgoOrder[],
    orderLookups: 0,
    algoLookups: 0,
  };

  const reset = (): void => {
    state.orderOutcome = 'ANSWERED';
    state.algoOutcome = 'ANSWERED';
    state.algoStatusOnLookup = 'NEW';
    state.lostAnswerError = () => Object.assign(new Error('timeout of 300000ms exceeded'), { code: 'ECONNABORTED', request: {} });
    state.marketFills = DEFAULT_MARKET_FILLS;
    state.answerCarriesAveragePrice = true;
    state.emptyFillReads = 0;
    state.fillReads = 0;
    state.beforeFillsAreRead = async () => {};
    state.beforeOrderIsAnswered = async () => {};
    state.orders = [];
    state.trades = [];
    state.algoOrders = [];
    state.orderLookups = 0;
    state.algoLookups = 0;
  };

  const rejection = (code: number, msg: string): { code: number; message: string; body: { code: number; msg: string } } => ({
    code,
    message: msg,
    body: { code, msg },
  });

  const resolveClientId = (requested: string | undefined, takenIds: string[]): string => {
    const clientId = requested ?? `${SDK_GENERATED_ID_PREFIX}${takenIds.length}sdkGenerated`;
    if (!CLIENT_ID_PATTERN.test(clientId)) throw rejection(-4015, 'Client order id is not valid.');
    return clientId;
  };

  const submitNewOrder = async (request: OrderRequest): Promise<ExchangeOrder> => {
    const clientOrderId = resolveClientId(request.newClientOrderId, state.orders.map((order) => order.clientOrderId));
    if (state.orderOutcome === 'REJECTED') throw rejection(-2019, 'Margin is insufficient.');
    if (state.orderOutcome === 'NEVER_REACHED_EXCHANGE') throw state.lostAnswerError();

    const isMarket = request.type === 'MARKET';
    const quantity = String(request.quantity ?? 0);
    const orderId = FIRST_ORDER_ID + state.orders.length;
    const averageFillPrice = state.marketFills.reduce((sum, fill) => sum + fill.price * fill.share, 0);
    if (isMarket) {
      for (const fill of state.marketFills) {
        const filledQuantity = (request.quantity ?? 0) * fill.share;
        state.trades.push({
          symbol: request.symbol,
          id: FIRST_TRADE_ID + state.trades.length,
          orderId,
          side: request.side,
          price: String(fill.price),
          qty: String(filledQuantity),
          realizedPnl: '0',
          quoteQty: String(fill.price * filledQuantity),
          commission: fill.commission,
          commissionAsset: 'USDT',
          time: EXCHANGE_TIME,
          buyer: request.side === 'BUY',
          maker: false,
        });
      }
    }
    const order: ExchangeOrder = {
      orderId,
      clientOrderId,
      symbol: request.symbol,
      side: request.side,
      type: request.type,
      origType: request.type,
      status: isMarket ? 'FILLED' : 'NEW',
      price: isMarket ? '0' : String(request.price ?? 0),
      avgPrice: isMarket && state.answerCarriesAveragePrice ? averageFillPrice.toFixed(5) : '0',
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

    await state.beforeOrderIsAnswered();
    if (state.orderOutcome === 'ACCEPTED_BUT_ANSWER_LOST') throw state.lostAnswerError();
    return order;
  };

  const getOrder = async (query: { symbol: string; origClientOrderId?: string; orderId?: number }): Promise<ExchangeOrder> => {
    state.orderLookups += 1;
    const order = state.orders.find(
      (candidate) => candidate.symbol === query.symbol
        && (candidate.clientOrderId === query.origClientOrderId || candidate.orderId === query.orderId),
    );
    if (!order) throw rejection(-2013, 'Order does not exist.');
    return order;
  };

  const getAccountTrades = async (query: { symbol: string; orderId?: number }): Promise<ExchangeTrade[]> => {
    await state.beforeFillsAreRead();
    state.fillReads += 1;
    if (state.fillReads <= state.emptyFillReads) return [];
    return state.trades.filter((trade) => trade.symbol === query.symbol && trade.orderId === query.orderId);
  };

  const getPositionsV3 = async (query: { symbol: string }) => {
    const filledQuantity = state.orders
      .filter((order) => order.symbol === query.symbol && order.status === 'FILLED')
      .reduce((sum, order) => sum + (order.side === 'BUY' ? 1 : -1) * parseFloat(order.executedQty), 0);
    return [{
      symbol: query.symbol,
      positionSide: 'BOTH',
      positionAmt: String(filledQuantity),
      entryPrice: state.orders[0]?.avgPrice ?? '0',
      markPrice: '50000',
      unRealizedProfit: '0',
      liquidationPrice: '45000',
      isolatedMargin: '0',
      notional: '0',
      isolatedWallet: '0',
      updateTime: EXCHANGE_TIME,
    }];
  };

  const submitNewAlgoOrder = async (request: AlgoRequest): Promise<ExchangeAlgoOrder> => {
    const clientAlgoId = resolveClientId(request.clientAlgoId, state.algoOrders.map((order) => order.clientAlgoId));
    if (state.algoOutcome === 'REJECTED') throw rejection(-2021, 'Order would immediately trigger.');
    if (state.algoOutcome === 'NEVER_REACHED_EXCHANGE') throw state.lostAnswerError();

    const algoOrder: ExchangeAlgoOrder = {
      algoId: FIRST_ALGO_ID + state.algoOrders.length,
      clientAlgoId,
      algoType: 'CONDITIONAL',
      orderType: request.type,
      symbol: request.symbol,
      side: request.side,
      positionSide: 'BOTH',
      quantity: String(request.quantity ?? '0'),
      triggerPrice: request.triggerPrice,
      algoStatus: 'NEW',
      reduceOnly: request.reduceOnly === 'true',
      closePosition: false,
      createTime: EXCHANGE_TIME,
      updateTime: EXCHANGE_TIME,
    };
    state.algoOrders.push(algoOrder);

    if (state.algoOutcome === 'ACCEPTED_BUT_ANSWER_LOST') throw state.lostAnswerError();
    return algoOrder;
  };

  const getAlgoOrder = async (query: { algoId?: number; clientAlgoId?: string }): Promise<ExchangeAlgoOrder> => {
    state.algoLookups += 1;
    const algoOrder = state.algoOrders.find(
      (candidate) => candidate.clientAlgoId === query.clientAlgoId || candidate.algoId === query.algoId,
    );
    if (!algoOrder) throw rejection(-2013, 'Order does not exist.');
    return { ...algoOrder, algoStatus: state.algoStatusOnLookup };
  };

  return { state, reset, submitNewOrder, getOrder, getAccountTrades, getPositionsV3, submitNewAlgoOrder, getAlgoOrder };
});

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class FakeBinanceClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
    async setMarginType() { return { code: 200, msg: 'success' }; }
    async getFuturesSymbolConfig() { return [{ symbol: 'BTCUSDT', marginType: 'CROSSED', leverage: '10' }]; }
    async getMarkPrice() { return { symbol: 'BTCUSDT', markPrice: '50000' }; }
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

const SYMBOL = 'BTCUSDT';
const FAR_FUTURE = Number.MAX_SAFE_INTEGER;
const TICKET_REFERENCE_PRICE = 50_000;
const AVERAGE_FILL_PRICE = 50_120;
const ENTRY_FEE = 0.20048;
const PRICE_BLENDED_BY_A_LATER_FILL = 50_130;
const STOP_LOSS = '49000';
const TAKE_PROFIT = '52000';
const STALE_STOP_LOSS = '48000';
const ENTRY_QUANTITY = '0.01';
const EXCHANGE_POSITION_ENTRY_PRICE = 50_125;
const ENTRY_FEE_OF_THE_OPEN_POSITION = 0.5;

const clearNetworkOutageCooldown = (): void => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(FAR_FUTURE);
  binanceApiCache.isOutage();
  clock.mockRestore();
};

const setupLiveFuturesWallet = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: encryptApiKey('live-api-key'),
    apiSecret: encryptApiKey('live-api-secret'),
  });
  return { user, session, wallet, caller: createAuthenticatedCaller(user, session) };
};

const callerRunningAfterOrderIsStored = (user: User, session: typeof sessions.$inferSelect, afterOrderIsStored: () => Promise<void>) => {
  const context = createAuthenticatedContext(user, session);
  const database = context.db;
  const databaseWithHook = new Proxy(database, {
    get(target, property, receiver) {
      if (property !== 'insert') return Reflect.get(target, property, receiver);
      return (table: Parameters<typeof target.insert>[0]) => {
        const insertion = target.insert(table);
        if (table !== orders) return insertion;
        return {
          values: async (row: Parameters<typeof insertion.values>[0]) => {
            const stored = await insertion.values(row);
            await afterOrderIsStored();
            return stored;
          },
        };
      };
    },
  });
  return createTestCaller({ ...context, db: databaseWithHook });
};

const deliverFillToUserStream = async (wallet: Wallet): Promise<void> => {
  const [order] = exchange.state.orders;
  const streamContext = {
    connections: new Map([[wallet.id, { apiClient: new USDMClient() }]]),
    getCachedWallet: async () => wallet,
    recentAlgoEntrySymbols: new Map<string, number>(),
  } as unknown as UserStreamContext;
  const fillEvent = createFuturesOrderUpdateEvent({
    symbol: order!.symbol,
    orderId: order!.orderId,
    status: 'FILLED',
    execType: 'TRADE',
    side: order!.side,
    avgPrice: order!.avgPrice,
    lastFilledPrice: order!.avgPrice,
    executedQty: order!.executedQty,
    realizedProfit: '0',
  }) as unknown as FuturesOrderUpdate;
  await handleOrderUpdate(streamContext, wallet.id, fillEvent);
};

const adoptPositionAsPositionSync = async (
  wallet: Wallet,
  adoption: { entryPrice?: number; stopLoss?: string; takeProfit?: string; stopLossAlgoId?: string } = {},
): Promise<string> => {
  const [adopted] = await getTestDatabase().insert(tradeExecutions).values({
    id: `exec-adopted-${wallet.id}`,
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: String(adoption.entryPrice ?? AVERAGE_FILL_PRICE),
    quantity: ENTRY_QUANTITY,
    openedAt: new Date(),
    status: 'open',
    entryOrderType: 'MARKET',
    marketType: 'FUTURES',
    leverage: 10,
    exitSource: 'MANUAL',
    ...(adoption.stopLoss ? { stopLoss: adoption.stopLoss } : {}),
    ...(adoption.takeProfit ? { takeProfit: adoption.takeProfit } : {}),
    ...(adoption.stopLossAlgoId ? { stopLossAlgoId: adoption.stopLossAlgoId, stopLossIsAlgo: true } : {}),
  }).returning({ id: tradeExecutions.id });
  return adopted!.id;
};

const protectionOrdersOnExchange = () => exchange.state.algoOrders.filter((order) => order.reduceOnly);
const protectionOrderOfType = (orderType: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET') =>
  protectionOrdersOnExchange().find((order) => order.orderType === orderType);

const ordersOf = (walletId: string) => getTestDatabase().select().from(orders).where(eq(orders.walletId, walletId));
const executionsOf = (walletId: string) => getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));

describe('Live futures entry through trading.createOrder', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
  });

  afterEach(() => {
    clearNetworkOutageCooldown();
  });

  describe('when a MARKET entry fills', () => {
    const placeMarketEntry = async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      const result = await caller.trading.createOrder({
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'BUY',
        type: 'MARKET',
        quantity: '0.01',
        referencePrice: TICKET_REFERENCE_PRICE,
      });
      const [execution] = await executionsOf(wallet.id);
      return { result, execution: execution! };
    };

    it('stores the average fill price and the entry fee the exchange charged', async () => {
      const { result, execution } = await placeMarketEntry();

      expect(parseFloat(execution.entryPrice)).toBe(AVERAGE_FILL_PRICE);
      expect(parseFloat(execution.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
      expect(result.openExecutions).toHaveLength(1);
      expect(parseFloat(result.openExecutions[0]!.entryPrice)).toBe(AVERAGE_FILL_PRICE);
      expect(parseFloat(result.openExecutions[0]!.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });

    it('takes the average price from the fills when the submit answer carries none', async () => {
      exchange.state.answerCarriesAveragePrice = false;

      const { execution } = await placeMarketEntry();

      expect(parseFloat(execution.entryPrice)).toBe(AVERAGE_FILL_PRICE);
      expect(parseFloat(execution.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });

    it('keeps the placeholder price when the fills carry no usable price', async () => {
      exchange.state.answerCarriesAveragePrice = false;
      exchange.state.marketFills = [{ price: 0, share: 1, commission: '0.20048000' }];

      const { execution } = await placeMarketEntry();

      expect(parseFloat(execution.entryPrice)).toBe(TICKET_REFERENCE_PRICE);
      expect(parseFloat(execution.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });

    it('records no execution at a zero price when neither the answer nor the ticket gives one', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.answerCarriesAveragePrice = false;

      await caller.trading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: ENTRY_QUANTITY });

      expect(await executionsOf(wallet.id)).toHaveLength(0);
      expect(await ordersOf(wallet.id)).toHaveLength(1);
    });

    it('reads the fills again when the first read comes back empty', async () => {
      exchange.state.emptyFillReads = 1;

      const { execution } = await placeMarketEntry();

      expect(parseFloat(execution.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });

    it('keeps the average price of the submit answer and no invented fee when the fills cannot be read', async () => {
      exchange.state.emptyFillReads = Number.POSITIVE_INFINITY;

      const { execution } = await placeMarketEntry();

      expect(parseFloat(execution.entryPrice)).toBe(AVERAGE_FILL_PRICE);
      expect(execution.entryFee).toBeNull();
    });

    it('stores the fee without overwriting a price that a later fill already blended', async () => {
      exchange.state.beforeFillsAreRead = async () => {
        await getTestDatabase().update(tradeExecutions).set({ entryPrice: String(PRICE_BLENDED_BY_A_LATER_FILL) });
      };

      const { execution } = await placeMarketEntry();

      expect(parseFloat(execution.entryPrice)).toBe(PRICE_BLENDED_BY_A_LATER_FILL);
      expect(parseFloat(execution.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });
  });

  describe('when another path opens the execution before the mutation does', () => {
    const marketEntryWithProtection = (walletId: string) => ({
      walletId,
      symbol: SYMBOL,
      side: 'BUY' as const,
      type: 'MARKET' as const,
      quantity: ENTRY_QUANTITY,
      referencePrice: TICKET_REFERENCE_PRICE,
      stopLoss: STOP_LOSS,
      takeProfit: TAKE_PROFIT,
    });

    it('places the requested SL/TP on the execution the user stream created', async () => {
      const { user, session, wallet } = await setupLiveFuturesWallet();
      const caller = callerRunningAfterOrderIsStored(user, session, () => deliverFillToUserStream(wallet));

      const result = await caller.trading.createOrder(marketEntryWithProtection(wallet.id));

      const executions = await executionsOf(wallet.id);
      expect(executions).toHaveLength(1);
      expect(executions[0]!.entryOrderId).toBe(result.orderId);
      expect(result.protectionErrors).toEqual([]);
      expect(protectionOrdersOnExchange()).toHaveLength(2);
      expect(executions[0]).toMatchObject({
        stopLossAlgoId: String(protectionOrderOfType('STOP_MARKET')!.algoId),
        stopLossIsAlgo: true,
        takeProfitAlgoId: String(protectionOrderOfType('TAKE_PROFIT_MARKET')!.algoId),
        takeProfitIsAlgo: true,
      });
      expect(parseFloat(executions[0]!.stopLoss!)).toBe(parseFloat(STOP_LOSS));
      expect(parseFloat(executions[0]!.takeProfit!)).toBe(parseFloat(TAKE_PROFIT));
      expect(parseFloat(executions[0]!.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });

    it('places the requested SL/TP on the execution position sync adopted', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      let adoptedExecutionId = '';
      exchange.state.beforeOrderIsAnswered = async () => {
        adoptedExecutionId = await adoptPositionAsPositionSync(wallet);
      };

      const result = await caller.trading.createOrder(marketEntryWithProtection(wallet.id));

      const executions = await executionsOf(wallet.id);
      expect(executions.map((execution) => execution.id)).toEqual([adoptedExecutionId]);
      expect(result.protectionErrors).toEqual([]);
      expect(protectionOrdersOnExchange()).toHaveLength(2);
      expect(executions[0]).toMatchObject({
        stopLossAlgoId: String(protectionOrderOfType('STOP_MARKET')!.algoId),
        takeProfitAlgoId: String(protectionOrderOfType('TAKE_PROFIT_MARKET')!.algoId),
      });
      expect(parseFloat(executions[0]!.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });

    it('places independent SL/TP orders without attaching them when the mode is INDEPENDENT', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.beforeOrderIsAnswered = async () => {
        await adoptPositionAsPositionSync(wallet);
      };

      const result = await caller.trading.createOrder({ ...marketEntryWithProtection(wallet.id), protectionMode: 'INDEPENDENT' });

      const [execution] = await executionsOf(wallet.id);
      expect(result.protectionErrors).toEqual([]);
      expect(protectionOrdersOnExchange()).toHaveLength(2);
      expect(execution).toMatchObject({ stopLoss: null, takeProfit: null, stopLossAlgoId: null, takeProfitAlgoId: null });
    });

    it('returns the failure of each leg in protectionErrors', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.algoOutcome = 'REJECTED';
      exchange.state.beforeOrderIsAnswered = async () => {
        await adoptPositionAsPositionSync(wallet);
      };

      const result = await caller.trading.createOrder(marketEntryWithProtection(wallet.id));

      const [execution] = await executionsOf(wallet.id);
      expect(result.protectionErrors).toHaveLength(2);
      expect(result.protectionErrors?.[0]).toContain('Stop loss was not placed');
      expect(result.protectionErrors?.[1]).toContain('Take profit was not placed');
      expect(execution).toMatchObject({ stopLossAlgoId: null, takeProfitAlgoId: null });
    });

    it('does not place a second set when the path that created the execution already protected it at the requested levels', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.beforeOrderIsAnswered = async () => {
        await adoptPositionAsPositionSync(wallet, { stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT, stopLossAlgoId: 'placed-by-position-sync' });
      };

      const result = await caller.trading.createOrder(marketEntryWithProtection(wallet.id));

      const [execution] = await executionsOf(wallet.id);
      expect(result.protectionErrors).toEqual([]);
      expect(protectionOrdersOnExchange()).toHaveLength(0);
      expect(execution!.stopLossAlgoId).toBe('placed-by-position-sync');
    });

    it('reports each requested leg that differs from the protection the other path left in place', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.beforeOrderIsAnswered = async () => {
        await adoptPositionAsPositionSync(wallet, { stopLoss: STALE_STOP_LOSS, stopLossAlgoId: 'placed-by-position-sync' });
      };

      const result = await caller.trading.createOrder(marketEntryWithProtection(wallet.id));

      const [execution] = await executionsOf(wallet.id);
      expect(result.protectionErrors).toEqual([
        'Stop loss was not placed: the position already carries protection orders at a different level',
        'Take profit was not placed: the position already carries protection orders at a different level',
      ]);
      expect(protectionOrdersOnExchange()).toHaveLength(0);
      expect(execution!.stopLossAlgoId).toBe('placed-by-position-sync');
      expect(parseFloat(execution!.stopLoss!)).toBe(parseFloat(STALE_STOP_LOSS));
    });

    it('keeps the price the other path took from the exchange when the submit answer carries none', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.answerCarriesAveragePrice = false;
      exchange.state.beforeOrderIsAnswered = async () => {
        await adoptPositionAsPositionSync(wallet, { entryPrice: EXCHANGE_POSITION_ENTRY_PRICE });
      };

      await caller.trading.createOrder(marketEntryWithProtection(wallet.id));

      const [execution] = await executionsOf(wallet.id);
      expect(parseFloat(execution!.entryPrice)).toBe(EXCHANGE_POSITION_ENTRY_PRICE);
      expect(parseFloat(execution!.entryFee!)).toBeCloseTo(ENTRY_FEE, 8);
    });

    it('does not attach the order to a position that was already open before it', async () => {
      const { caller, user, wallet } = await setupLiveFuturesWallet();
      const openPosition = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG' });
      await getTestDatabase()
        .update(tradeExecutions)
        .set({ entryFee: String(ENTRY_FEE_OF_THE_OPEN_POSITION) })
        .where(eq(tradeExecutions.id, openPosition.id));

      await caller.trading.createOrder(marketEntryWithProtection(wallet.id));

      const executions = await executionsOf(wallet.id);
      expect(executions.map((execution) => execution.id)).toEqual([openPosition.id]);
      expect(executions[0]).toMatchObject({ stopLossAlgoId: null, takeProfitAlgoId: null });
      expect(parseFloat(executions[0]!.entryFee!)).toBe(ENTRY_FEE_OF_THE_OPEN_POSITION);
    });
  });

  describe('when the ticket carries prices between two ticks', () => {
    const levelsOf = (row: { stopLoss: string | null; takeProfit: string | null }) => [parseFloat(row.stopLoss ?? '0'), parseFloat(row.takeProfit ?? '0')];
    const ticket = { symbol: SYMBOL, side: 'BUY' as const, quantity: ENTRY_QUANTITY, stopLoss: '48999.94', takeProfit: '52000.06' };
    const LEVELS_ON_THE_EXCHANGE = [48999.9, 52000.1];

    it('stores the entry price and the levels of a LIMIT entry as the exchange has them', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();

      await caller.trading.createOrder({ ...ticket, walletId: wallet.id, type: 'LIMIT', price: '49328.16' });

      const [execution] = await executionsOf(wallet.id);
      const [order] = await ordersOf(wallet.id);
      expect(exchange.state.orders[0]!.price).toBe('49328.2');
      expect([parseFloat(execution!.entryPrice), parseFloat(execution!.limitEntryPrice!)]).toEqual([49328.2, 49328.2]);
      expect(levelsOf(execution!)).toEqual(LEVELS_ON_THE_EXCHANGE);
      expect(parseFloat(execution!.originalStopLoss!)).toBe(48999.9);
      expect([order!.stopLossIntent, order!.takeProfitIntent].map((level) => parseFloat(level!))).toEqual(LEVELS_ON_THE_EXCHANGE);
    });

    it('stores the levels of a conditional entry as they will be sent', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();

      await caller.trading.createOrder({ ...ticket, walletId: wallet.id, type: 'STOP_MARKET', stopPrice: '51000.04' });

      const [execution] = await executionsOf(wallet.id);
      const [order] = await ordersOf(wallet.id);
      expect(exchange.state.algoOrders[0]!.triggerPrice).toBe('51000');
      expect(parseFloat(execution!.entryPrice)).toBe(51_000);
      expect(levelsOf(execution!)).toEqual(LEVELS_ON_THE_EXCHANGE);
      expect(parseFloat(execution!.originalStopLoss!)).toBe(48999.9);
      expect([order!.stopLossIntent, order!.takeProfitIntent].map((level) => parseFloat(level!))).toEqual(LEVELS_ON_THE_EXCHANGE);
    });

    it('stores the levels of a MARKET entry at the trigger prices of the orders it placed', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();

      await caller.trading.createOrder({ ...ticket, walletId: wallet.id, type: 'MARKET', referencePrice: TICKET_REFERENCE_PRICE });

      const [execution] = await executionsOf(wallet.id);
      expect(levelsOf(execution!)).toEqual(LEVELS_ON_THE_EXCHANGE);
      expect(levelsOf(execution!)).toEqual([
        parseFloat(protectionOrderOfType('STOP_MARKET')!.triggerPrice!),
        parseFloat(protectionOrderOfType('TAKE_PROFIT_MARKET')!.triggerPrice!),
      ]);
      expect(parseFloat(execution!.originalStopLoss!)).toBe(48999.9);
    });

    it('takes the protection another path placed at the rounded levels as the requested one', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.beforeOrderIsAnswered = async () => {
        await adoptPositionAsPositionSync(wallet, { stopLoss: '48999.9', takeProfit: '52000.1', stopLossAlgoId: 'placed-by-position-sync' });
      };

      const result = await caller.trading.createOrder({ ...ticket, walletId: wallet.id, type: 'MARKET', referencePrice: TICKET_REFERENCE_PRICE });

      expect(result.protectionErrors).toEqual([]);
      expect(protectionOrdersOnExchange()).toHaveLength(0);
    });

    it('stores no level the ticket did not carry', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();

      await caller.trading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'LIMIT', quantity: ENTRY_QUANTITY, price: '49328.16', takeProfit: '52000.06' });

      const [execution] = await executionsOf(wallet.id);
      expect(execution).toMatchObject({ stopLoss: null, originalStopLoss: null });
      expect(parseFloat(execution!.takeProfit!)).toBe(52000.1);
    });
  });

  describe('when the answer to the submit never arrives', () => {
    it('reports a MARKET entry the exchange accepted as placed, without a second order', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.orderOutcome = 'ACCEPTED_BUT_ANSWER_LOST';

      const result = await caller.trading.createOrder({
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'BUY',
        type: 'MARKET',
        quantity: '0.01',
        referencePrice: 50_000,
      });

      expect(exchange.state.orders).toHaveLength(1);
      expect(result.orderId).toBe(String(exchange.state.orders[0]!.orderId));
      expect(result.status).toBe('FILLED');

      const storedOrders = await ordersOf(wallet.id);
      expect(storedOrders.map((order) => order.orderId)).toEqual([result.orderId]);

      const storedExecutions = await executionsOf(wallet.id);
      expect(storedExecutions).toHaveLength(1);
      expect(storedExecutions[0]).toMatchObject({ status: 'open', side: 'LONG', entryOrderId: result.orderId });
    });

    it('reports a LIMIT entry the exchange accepted as a pending order', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.orderOutcome = 'ACCEPTED_BUT_ANSWER_LOST';

      const result = await caller.trading.createOrder({
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'BUY',
        type: 'LIMIT',
        quantity: '0.01',
        price: '49000',
      });

      expect(exchange.state.orders).toHaveLength(1);
      expect(result.status).toBe('NEW');

      const storedExecutions = await executionsOf(wallet.id);
      expect(storedExecutions).toHaveLength(1);
      expect(storedExecutions[0]).toMatchObject({ status: 'pending', side: 'LONG', entryOrderId: result.orderId });
    });

    it('reports a conditional entry the exchange accepted as placed, even with the network cooldown armed', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.algoOutcome = 'ACCEPTED_BUT_ANSWER_LOST';
      exchange.state.lostAnswerError = () => Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT', request: {} });

      const result = await caller.trading.createOrder({
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'BUY',
        type: 'STOP_MARKET',
        quantity: '0.01',
        stopPrice: '51000',
      });

      expect(exchange.state.algoOrders).toHaveLength(1);
      expect(result.orderId).toBe(String(exchange.state.algoOrders[0]!.algoId));

      const storedOrders = await ordersOf(wallet.id);
      expect(storedOrders.map((order) => order.orderId)).toEqual([result.orderId]);

      const storedExecutions = await executionsOf(wallet.id);
      expect(storedExecutions).toHaveLength(1);
      expect(storedExecutions[0]).toMatchObject({ status: 'pending', side: 'LONG', entryOrderId: result.orderId });
    });

    it.each(['CANCELED', 'REJECTED', 'EXPIRED'])('fails a conditional entry the exchange accepted and then left %s', async (deadStatus) => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.algoOutcome = 'ACCEPTED_BUT_ANSWER_LOST';
      exchange.state.algoStatusOnLookup = deadStatus;

      await expect(
        caller.trading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', quantity: '0.01', stopPrice: '51000' }),
      ).rejects.toThrow('timeout of 300000ms exceeded');

      expect(await ordersOf(wallet.id)).toHaveLength(0);
      expect(await executionsOf(wallet.id)).toHaveLength(0);
    });

    it('fails a MARKET entry the exchange never received and stores nothing', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.orderOutcome = 'NEVER_REACHED_EXCHANGE';

      await expect(
        caller.trading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: '0.01', referencePrice: 50_000 }),
      ).rejects.toThrow('timeout of 300000ms exceeded');

      expect(exchange.state.orders).toHaveLength(0);
      expect(exchange.state.orderLookups).toBeGreaterThan(0);
      expect(await ordersOf(wallet.id)).toHaveLength(0);
      expect(await executionsOf(wallet.id)).toHaveLength(0);
    });

    it('fails a conditional entry the exchange never received and stores nothing', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.algoOutcome = 'NEVER_REACHED_EXCHANGE';

      await expect(
        caller.trading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', quantity: '0.01', stopPrice: '51000' }),
      ).rejects.toThrow('timeout of 300000ms exceeded');

      expect(exchange.state.algoOrders).toHaveLength(0);
      expect(exchange.state.algoLookups).toBeGreaterThan(0);
      expect(await ordersOf(wallet.id)).toHaveLength(0);
      expect(await executionsOf(wallet.id)).toHaveLength(0);
    });
  });

  describe('when the exchange rejects the entry', () => {
    it('fails at once with the exchange reason and never looks the order up', async () => {
      const { caller, wallet } = await setupLiveFuturesWallet();
      exchange.state.orderOutcome = 'REJECTED';

      const failure = await caller.trading
        .createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: '0.01', referencePrice: 50_000 })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(TRPCError);
      expect((failure as TRPCError).code).toBe('BAD_REQUEST');
      expect((failure as TRPCError).message).toBe('Margin is insufficient.');
      expect(exchange.state.orderLookups).toBe(0);
      expect(await ordersOf(wallet.id)).toHaveLength(0);
    });
  });
});
