import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions } from '../../db/schema';
import { binanceApiCache } from '../../services/binance-api-cache';
import { encryptApiKey } from '../../services/encryption';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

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

  return { state, reset, submitNewOrder, getOrder, getAccountTrades, submitNewAlgoOrder, getAlgoOrder };
});

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class FakeBinanceClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
    async setMarginType() { return { code: 200, msg: 'success' }; }
    async getFuturesSymbolConfig() { return [{ symbol: 'BTCUSDT', marginType: 'CROSSED', leverage: '10' }]; }
    async getMarkPrice() { return { symbol: 'BTCUSDT', markPrice: '50000' }; }
    submitNewOrder = exchange.submitNewOrder;
    getOrder = exchange.getOrder;
    getAccountTrades = exchange.getAccountTrades;
    submitNewAlgoOrder = exchange.submitNewAlgoOrder;
    getAlgoOrder = exchange.getAlgoOrder;
  }
  return { ...actual, USDMClient: FakeBinanceClient, MainClient: FakeBinanceClient };
});

vi.mock('../../services/min-notional-filter', async () => {
  const actual = await vi.importActual<typeof import('../../services/min-notional-filter')>('../../services/min-notional-filter');
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return { ...actual, getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }) };
});

const SYMBOL = 'BTCUSDT';
const FAR_FUTURE = Number.MAX_SAFE_INTEGER;
const TICKET_REFERENCE_PRICE = 50_000;
const AVERAGE_FILL_PRICE = 50_120;
const ENTRY_FEE = 0.20048;
const PRICE_BLENDED_BY_A_LATER_FILL = 50_130;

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
  return { user, wallet, caller: createAuthenticatedCaller(user, session) };
};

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
