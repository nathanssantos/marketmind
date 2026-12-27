import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { orders, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const exchange = {
  getOpenAlgoOrders: vi.fn(),
  getAllOpenOrders: vi.fn(),
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
  getOrder: vi.fn(),
  getAlgoOrder: vi.fn(),
};
const mockEmitOrderUpdate = vi.fn();
const algoOrderBook = createFakeFuturesExchange();

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => exchange),
}));

vi.mock('../../services/user-stream/handle-algo-update', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/handle-algo-update')>();
  return { handleAlgoOrderUpdate: vi.fn(actual.handleAlgoOrderUpdate) };
});

vi.mock('../../services/binance-time-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-time-sync')>()),
  getBinanceTimeOffset: vi.fn(() => 0),
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({
    getSymbolFilters: vi.fn().mockResolvedValue(new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]])),
  })),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate: (...args: unknown[]) => mockEmitOrderUpdate(...args),
    emitOrderCancelled: vi.fn(),
    emitWalletUpdate: vi.fn(),
    emitRiskAlert: vi.fn(),
    emitTradeNotification: vi.fn(),
    emitPositionClosed: vi.fn(),
  })),
}));

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

vi.mock('../../services/position-sync', () => ({
  positionSyncService: { syncWallet: vi.fn() },
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { getBinanceTimeOffset } from '../../services/binance-time-sync';
import { logger } from '../../services/logger';
import { OrderSyncService } from '../../services/order-sync';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';

const SYMBOL = 'BTCUSDT';
const ENTRY_ALGO_ID = 4000001122;
const ORDER_PLACED_BY_ALGO_ID = 912345678901;
const LIMIT_ENTRY_ORDER_ID = 912345670000;
const TRIGGER_PRICE = '49300';
const QUANTITY = '0.003';
const PARTLY_FILLED_QUANTITY = '0.001';
const FILL_PRICE = '49322.1';
const ATTACHED_STOP_LOSS = '48000';
const ENTRY_FEE = '0.07398315';
const COMMISSION_ASSET = 'USDT';
const EXCHANGE_BREAK_EVEN = '49346.76105';
const LEVERAGE = 10;
const EXCHANGE_TIME = 1_782_000_000_000;
const ONE_SECOND_MS = 1_000;
const ONE_HOUR_MS = 3_600_000;

const ORDER_UNKNOWN_TO_THIS_ENDPOINT = { code: -2013, msg: 'Order does not exist.' };
const ACTIVATION_LEFT_PENDING_LOG = '[OrderSync] Filled conditional entry could not be opened — order and execution left untouched';
const PARTIAL_FILL_LOG = '[OrderSync] Order placed by a triggered conditional order ended partially filled — entry treated as filled';

type AlgoStatus = 'NEW' | 'CANCELED' | 'TRIGGERING' | 'TRIGGERED' | 'FINISHED' | 'REJECTED' | 'EXPIRED';
const ALGO_STATUS_UNKNOWN_TO_THE_APP = 'PENDING_REVIEW';

const algoOrderOnExchange = (algoStatus: AlgoStatus | typeof ALGO_STATUS_UNKNOWN_TO_THE_APP, placedOrderId: number | '' = '') => ({
  algoId: ENTRY_ALGO_ID,
  clientAlgoId: `client-${ENTRY_ALGO_ID}`,
  algoType: 'CONDITIONAL',
  orderType: 'STOP_MARKET',
  symbol: SYMBOL,
  side: 'BUY',
  positionSide: 'BOTH',
  timeInForce: 'GTC',
  quantity: QUANTITY,
  algoStatus,
  triggerPrice: TRIGGER_PRICE,
  price: '0',
  workingType: 'MARK_PRICE',
  closePosition: false,
  priceProtect: true,
  reduceOnly: false,
  createTime: EXCHANGE_TIME,
  updateTime: EXCHANGE_TIME,
  actualOrderId: placedOrderId === '' ? '' : String(placedOrderId),
  actualPrice: placedOrderId === '' ? '0' : FILL_PRICE,
});

const orderPlacedByAlgo = (status: string, executedQty: string, fillPrice: string = FILL_PRICE) => ({
  orderId: ORDER_PLACED_BY_ALGO_ID,
  symbol: SYMBOL,
  status,
  avgPrice: parseFloat(executedQty) > 0 ? fillPrice : '0',
  executedQty,
  origQty: QUANTITY,
  type: 'MARKET',
  side: 'BUY',
});

const letTheExchangeAnswer = (answers: {
  algoOrder?: ReturnType<typeof algoOrderOnExchange>;
  placedOrder?: ReturnType<typeof orderPlacedByAlgo>;
}): void => {
  exchange.getAlgoOrder.mockImplementation(async ({ algoId }: { algoId: number }) => {
    if (algoId === ENTRY_ALGO_ID && answers.algoOrder) return answers.algoOrder;
    throw ORDER_UNKNOWN_TO_THIS_ENDPOINT;
  });
  exchange.getOrder.mockImplementation(async ({ orderId }: { orderId: number }) => {
    if (orderId === ORDER_PLACED_BY_ALGO_ID && answers.placedOrder) return answers.placedOrder;
    throw ORDER_UNKNOWN_TO_THIS_ENDPOINT;
  });
};

const letTheExchangeHoldTheFilledPosition = (positionAmt: string = QUANTITY, entryPrice: string = FILL_PRICE): void => {
  exchange.getPositionsV3.mockResolvedValue([{
    symbol: SYMBOL,
    positionSide: 'BOTH',
    positionAmt,
    entryPrice,
    breakEvenPrice: EXCHANGE_BREAK_EVEN,
    markPrice: FILL_PRICE,
    unRealizedProfit: '0',
    liquidationPrice: '41200.5',
    isolatedMargin: '0',
    notional: '147.9663',
    isolatedWallet: '0',
    updateTime: EXCHANGE_TIME,
  }]);
  exchange.getAccountTrades.mockImplementation(async ({ orderId }: { orderId: number }) =>
    orderId === ORDER_PLACED_BY_ALGO_ID
      ? [{ symbol: SYMBOL, orderId, side: 'BUY', price: FILL_PRICE, qty: positionAmt, commission: ENTRY_FEE, commissionAsset: COMMISSION_ASSET, realizedPnl: '0', time: EXCHANGE_TIME }]
      : []);
};

const connectUserStream = (walletId: string): void => {
  binanceFuturesUserStreamService.connections.set(walletId, {
    wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
    apiClient: exchange as unknown as USDMClient,
  });
};

const createLiveFuturesWallet = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  return { user, wallet };
};

const placeConditionalEntry = async (executionStatus: 'pending' | 'open' = 'pending', attachedStopLoss: string | null = null) => {
  const { user, wallet } = await createLiveFuturesWallet();
  await createTestOrder({
    userId: user.id,
    walletId: wallet.id,
    orderId: String(ENTRY_ALGO_ID),
    symbol: SYMBOL,
    side: 'BUY',
    type: 'STOP_MARKET',
    price: TRIGGER_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: TRIGGER_PRICE,
    limitEntryPrice: TRIGGER_PRICE,
    quantity: QUANTITY,
    entryOrderId: String(ENTRY_ALGO_ID),
    entryOrderType: 'STOP_MARKET',
    stopLoss: attachedStopLoss,
    status: executionStatus,
    openedAt: new Date(EXCHANGE_TIME),
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
  return { wallet, executionId };
};

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const readOrder = async (orderId: number) => {
  const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, String(orderId)));
  if (!order) throw new Error(`Order ${orderId} not found`);
  return order;
};

const syncOnlyWallet = async () => {
  const results = await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
  const [result] = results;
  if (!result || results.length !== 1) throw new Error(`Expected one synced wallet, got ${results.length}`);
  return result;
};

describe('order sync of a conditional entry that left the open algo orders', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    vi.mocked(getBinanceTimeOffset).mockReturnValue(0);
    exchange.getOpenAlgoOrders.mockResolvedValue([]);
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getPositionsV3.mockResolvedValue([]);
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [] });
    letTheExchangeAnswer({});
    algoOrderBook.reset();
  });

  afterEach(() => {
    binanceFuturesUserStreamService.connections.clear();
    vi.restoreAllMocks();
  });

  it('opens the pending execution and marks the order filled when the exchange filled the entry', async () => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({
      algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID),
      placedOrder: orderPlacedByAlgo('FILLED', QUANTITY),
    });

    const result = await syncOnlyWallet();

    expect(result.synced).toBe(true);
    const order = await readOrder(ENTRY_ALGO_ID);
    expect(order.status).toBe('FILLED');
    expect(order.executedQty).toBe(QUANTITY);
    expect((await readExecution(executionId)).status).toBe('open');
    expect(mockEmitOrderUpdate).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'EXPIRED' }));
  });

  it('takes the fill price, the entry fee and the break-even from the exchange when the wallet stream is connected', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connectUserStream(wallet.id);
    letTheExchangeHoldTheFilledPosition();
    letTheExchangeAnswer({
      algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID),
      placedOrder: orderPlacedByAlgo('FILLED', QUANTITY),
    });

    await syncOnlyWallet();

    const execution = await readExecution(executionId);
    expect(execution.status).toBe('open');
    expect(parseFloat(execution.entryPrice)).toBe(parseFloat(FILL_PRICE));
    expect(parseFloat(execution.entryFee ?? '0')).toBe(parseFloat(ENTRY_FEE));
    expect(execution.commissionAsset).toBe(COMMISSION_ASSET);
    expect(parseFloat(execution.breakevenPrice ?? '0')).toBe(parseFloat(EXCHANGE_BREAK_EVEN));
  });

  describe('with a stop loss attached to the entry', () => {
    const recoverEntryWithAttachedStop = async (recovery: {
      streamConnected: boolean;
      placedOrder: ReturnType<typeof orderPlacedByAlgo>;
      positionOnExchange?: { quantity: string; entryPrice: string };
    }) => {
      const { wallet, executionId } = await placeConditionalEntry('pending', ATTACHED_STOP_LOSS);
      const debouncedUpdates: Array<Parameters<typeof binanceFuturesUserStreamService.scheduleDebouncedSlTpUpdate>> = [];
      vi.spyOn(binanceFuturesUserStreamService, 'scheduleDebouncedSlTpUpdate').mockImplementation((...scheduled) => {
        debouncedUpdates.push(scheduled);
      });
      if (recovery.streamConnected) connectUserStream(wallet.id);
      if (recovery.positionOnExchange) letTheExchangeHoldTheFilledPosition(recovery.positionOnExchange.quantity, recovery.positionOnExchange.entryPrice);
      letTheExchangeAnswer({
        algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID),
        placedOrder: recovery.placedOrder,
      });

      await syncOnlyWallet();
      for (const [scheduledExecutionId, walletId, symbol] of debouncedUpdates) {
        await executeDebouncedSlTpUpdate(binanceFuturesUserStreamService, scheduledExecutionId, walletId, symbol);
      }

      const row = await readExecution(executionId);
      const stopsOnExchange = algoOrderBook.openAlgoOrders('STOP_MARKET');
      return {
        status: row.status,
        quantity: parseFloat(row.quantity),
        entryPrice: parseFloat(row.entryPrice),
        entryFee: row.entryFee === null ? null : parseFloat(row.entryFee),
        rowLinksTheStopOnExchange: row.stopLossAlgoId !== null && row.stopLossAlgoId === stopsOnExchange[0]?.algoId,
        stopsOnExchange: stopsOnExchange.map((stop) => ({
          side: stop.side,
          reduceOnly: stop.reduceOnly,
          quantity: parseFloat(stop.quantity),
          triggerPrice: parseFloat(stop.triggerPrice ?? '0'),
        })),
        openStopsAfterEachExchangeRequest: algoOrderBook.openCountAfterEachRequest('STOP_MARKET'),
      };
    };

    const oneStopFor = (quantity: string) => [
      { side: 'SELL', reduceOnly: true, quantity: parseFloat(quantity), triggerPrice: parseFloat(ATTACHED_STOP_LOSS) },
    ];

    it.each([
      { moment: 'five seconds ago', age: 5 * ONE_SECOND_MS, clockOffset: 0 },
      { moment: 'two seconds ahead of the local clock', age: -2 * ONE_SECOND_MS, clockOffset: 0 },
      { moment: 'five seconds ago with the local clock an hour ahead', age: 5 * ONE_SECOND_MS, clockOffset: -ONE_HOUR_MS },
    ])('leaves to the stream an entry that finished $moment and opens it with one stop once the stream had its time', async ({ age, clockOffset }) => {
      vi.mocked(getBinanceTimeOffset).mockReturnValue(clockOffset);
      const { wallet, executionId } = await placeConditionalEntry('pending', ATTACHED_STOP_LOSS);
      connectUserStream(wallet.id);
      letTheExchangeHoldTheFilledPosition(QUANTITY, FILL_PRICE);
      const finishedAt = (updateTime: number) => letTheExchangeAnswer({
        algoOrder: { ...algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID), updateTime },
        placedOrder: orderPlacedByAlgo('FILLED', QUANTITY),
      });

      finishedAt(Date.now() + clockOffset - age);
      await syncOnlyWallet();

      expect((await readExecution(executionId)).status).toBe('pending');
      expect(algoOrderBook.openAlgoOrders('STOP_MARKET')).toEqual([]);

      finishedAt(Date.now() + clockOffset - 20 * ONE_SECOND_MS);
      await syncOnlyWallet();

      expect((await readExecution(executionId)).status).toBe('open');
      expect(algoOrderBook.openAlgoOrders('STOP_MARKET')).toHaveLength(1);
    });

    it('ends with one stop for the filled quantity when the stream is connected and the fill differs from the trigger price', async () => {
      const recovered = await recoverEntryWithAttachedStop({
        streamConnected: true,
        placedOrder: orderPlacedByAlgo('FILLED', QUANTITY),
        positionOnExchange: { quantity: QUANTITY, entryPrice: FILL_PRICE },
      });

      expect(recovered).toEqual({
        status: 'open',
        quantity: parseFloat(QUANTITY),
        entryPrice: parseFloat(FILL_PRICE),
        entryFee: parseFloat(ENTRY_FEE),
        rowLinksTheStopOnExchange: true,
        stopsOnExchange: oneStopFor(QUANTITY),
        openStopsAfterEachExchangeRequest: [1],
      });
    });

    it('ends with one stop for the filled quantity when the wallet has no stream connection', async () => {
      const recovered = await recoverEntryWithAttachedStop({
        streamConnected: false,
        placedOrder: orderPlacedByAlgo('FILLED', QUANTITY),
      });

      expect(recovered).toEqual({
        status: 'open',
        quantity: parseFloat(QUANTITY),
        entryPrice: parseFloat(FILL_PRICE),
        entryFee: null,
        rowLinksTheStopOnExchange: true,
        stopsOnExchange: oneStopFor(QUANTITY),
        openStopsAfterEachExchangeRequest: [1],
      });
    });

    it('ends with one stop for the filled quantity when the fill is exactly at the trigger price and quantity', async () => {
      const recovered = await recoverEntryWithAttachedStop({
        streamConnected: true,
        placedOrder: orderPlacedByAlgo('FILLED', QUANTITY, TRIGGER_PRICE),
        positionOnExchange: { quantity: QUANTITY, entryPrice: TRIGGER_PRICE },
      });

      expect(recovered).toEqual({
        status: 'open',
        quantity: parseFloat(QUANTITY),
        entryPrice: parseFloat(TRIGGER_PRICE),
        entryFee: parseFloat(ENTRY_FEE),
        rowLinksTheStopOnExchange: true,
        stopsOnExchange: oneStopFor(QUANTITY),
        openStopsAfterEachExchangeRequest: [1],
      });
    });

    it('ends with one stop for the executed quantity when the entry was partially filled and the stream is connected', async () => {
      const recovered = await recoverEntryWithAttachedStop({
        streamConnected: true,
        placedOrder: orderPlacedByAlgo('EXPIRED', PARTLY_FILLED_QUANTITY),
        positionOnExchange: { quantity: PARTLY_FILLED_QUANTITY, entryPrice: FILL_PRICE },
      });

      expect(recovered).toEqual({
        status: 'open',
        quantity: parseFloat(PARTLY_FILLED_QUANTITY),
        entryPrice: parseFloat(FILL_PRICE),
        entryFee: parseFloat(ENTRY_FEE),
        rowLinksTheStopOnExchange: true,
        stopsOnExchange: oneStopFor(PARTLY_FILLED_QUANTITY),
        openStopsAfterEachExchangeRequest: [1],
      });
    });

    it('ends with one stop for the executed quantity when the entry was partially filled and the wallet has no stream connection', async () => {
      const recovered = await recoverEntryWithAttachedStop({
        streamConnected: false,
        placedOrder: orderPlacedByAlgo('EXPIRED', PARTLY_FILLED_QUANTITY),
      });

      expect(recovered).toEqual({
        status: 'open',
        quantity: parseFloat(PARTLY_FILLED_QUANTITY),
        entryPrice: parseFloat(FILL_PRICE),
        entryFee: null,
        rowLinksTheStopOnExchange: true,
        stopsOnExchange: oneStopFor(PARTLY_FILLED_QUANTITY),
        openStopsAfterEachExchangeRequest: [1],
      });
    });
  });

  it('stores the entry fee and the break-even of an entry the stream opened before it lost the finished report', async () => {
    const { wallet, executionId } = await placeConditionalEntry('open');
    connectUserStream(wallet.id);
    letTheExchangeHoldTheFilledPosition();
    letTheExchangeAnswer({
      algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID),
      placedOrder: orderPlacedByAlgo('FILLED', QUANTITY),
    });

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('FILLED');
    const execution = await readExecution(executionId);
    expect(execution.status).toBe('open');
    expect(parseFloat(execution.entryFee ?? '0')).toBe(parseFloat(ENTRY_FEE));
    expect(parseFloat(execution.breakevenPrice ?? '0')).toBe(parseFloat(EXCHANGE_BREAK_EVEN));
  });

  it.each<AlgoStatus>(['NEW', 'TRIGGERING'])('leaves the order and the pending execution untouched while the algo order is %s', async (algoStatus) => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({ algoOrder: algoOrderOnExchange(algoStatus) });

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('NEW');
    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it('leaves both untouched when the exchange reports an algo status the app does not know', async () => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({ algoOrder: algoOrderOnExchange(ALGO_STATUS_UNKNOWN_TO_THE_APP) });

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('NEW');
    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it.each([
    { placedOrderStatus: 'NEW', executedQty: '0' },
    { placedOrderStatus: 'PARTIALLY_FILLED', executedQty: PARTLY_FILLED_QUANTITY },
  ])('leaves both untouched while the order placed by the algo is $placedOrderStatus in the matching engine', async ({ placedOrderStatus, executedQty }) => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({
      algoOrder: algoOrderOnExchange('TRIGGERED', ORDER_PLACED_BY_ALGO_ID),
      placedOrder: orderPlacedByAlgo(placedOrderStatus, executedQty),
    });

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('NEW');
    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it('leaves both untouched when the algo order triggered and the order it placed is not known yet', async () => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({ algoOrder: algoOrderOnExchange('TRIGGERED') });

    await syncOnlyWallet();

    expect(exchange.getOrder).not.toHaveBeenCalled();
    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('NEW');
    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it('leaves both untouched when the order placed by the algo cannot be read', async () => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({ algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID) });

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('NEW');
    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it.each([
    { algoStatus: 'CANCELED' as const, orderStatus: 'CANCELED' },
    { algoStatus: 'EXPIRED' as const, orderStatus: 'EXPIRED' },
    { algoStatus: 'REJECTED' as const, orderStatus: 'EXPIRED' },
  ])('marks the order $orderStatus and cancels the pending execution when the algo order is $algoStatus', async ({ algoStatus, orderStatus }) => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({ algoOrder: algoOrderOnExchange(algoStatus) });

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe(orderStatus);
    expect((await readExecution(executionId)).status).toBe('cancelled');
  });

  it('marks the order expired and cancels the pending execution when the algo endpoint no longer knows the order', async () => {
    const { executionId } = await placeConditionalEntry();

    await syncOnlyWallet();

    expect(exchange.getAlgoOrder).toHaveBeenCalledWith({ algoId: ENTRY_ALGO_ID });
    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('EXPIRED');
    expect((await readExecution(executionId)).status).toBe('cancelled');
  });

  it.each([
    { placedOrderStatus: 'EXPIRED', orderStatus: 'EXPIRED' },
    { placedOrderStatus: 'CANCELED', orderStatus: 'CANCELED' },
  ])('marks the order $orderStatus and cancels the pending execution when the order placed by the algo ended $placedOrderStatus with nothing filled', async ({ placedOrderStatus, orderStatus }) => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({
      algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID),
      placedOrder: orderPlacedByAlgo(placedOrderStatus, '0'),
    });

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe(orderStatus);
    expect((await readExecution(executionId)).status).toBe('cancelled');
    expect(handleAlgoOrderUpdate).not.toHaveBeenCalled();
  });

  it.each(['EXPIRED', 'CANCELED'])('opens the pending execution with the exchange quantity when the order placed by the algo ended %s partially filled', async (placedOrderStatus) => {
    const { wallet, executionId } = await placeConditionalEntry();
    connectUserStream(wallet.id);
    letTheExchangeHoldTheFilledPosition(PARTLY_FILLED_QUANTITY);
    letTheExchangeAnswer({
      algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID),
      placedOrder: orderPlacedByAlgo(placedOrderStatus, PARTLY_FILLED_QUANTITY),
    });

    await syncOnlyWallet();

    const order = await readOrder(ENTRY_ALGO_ID);
    expect(order.status).toBe('FILLED');
    expect(order.executedQty).toBe(PARTLY_FILLED_QUANTITY);
    const execution = await readExecution(executionId);
    expect(execution.status).toBe('open');
    expect(parseFloat(execution.quantity)).toBe(parseFloat(PARTLY_FILLED_QUANTITY));
    expect(parseFloat(execution.entryPrice)).toBe(parseFloat(FILL_PRICE));
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: String(ENTRY_ALGO_ID), placedOrderId: ORDER_PLACED_BY_ALGO_ID, placedOrderStatus, executedQty: PARTLY_FILLED_QUANTITY }),
      PARTIAL_FILL_LOG,
    );
  });

  it('leaves both untouched and says so when the activation does not open the execution', async () => {
    const { executionId } = await placeConditionalEntry();
    letTheExchangeAnswer({
      algoOrder: algoOrderOnExchange('FINISHED', ORDER_PLACED_BY_ALGO_ID),
      placedOrder: orderPlacedByAlgo('FILLED', QUANTITY),
    });
    vi.mocked(handleAlgoOrderUpdate).mockImplementationOnce(async () => undefined);

    await syncOnlyWallet();

    expect((await readOrder(ENTRY_ALGO_ID)).status).toBe('NEW');
    expect((await readExecution(executionId)).status).toBe('pending');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: String(ENTRY_ALGO_ID), symbol: SYMBOL }),
      ACTIVATION_LEFT_PENDING_LOG,
    );
  });

  it('still asks the regular order endpoint about a limit entry', async () => {
    const { user, wallet } = await createLiveFuturesWallet();
    await createTestOrder({
      userId: user.id,
      walletId: wallet.id,
      orderId: String(LIMIT_ENTRY_ORDER_ID),
      symbol: SYMBOL,
      side: 'BUY',
      type: 'LIMIT',
      price: TRIGGER_PRICE,
      origQty: QUANTITY,
      executedQty: '0',
      status: 'NEW',
    });
    exchange.getOrder.mockResolvedValue({ orderId: LIMIT_ENTRY_ORDER_ID, symbol: SYMBOL, status: 'CANCELED', avgPrice: '0', executedQty: '0' });

    await syncOnlyWallet();

    expect(exchange.getOrder).toHaveBeenCalledWith({ symbol: SYMBOL, orderId: LIMIT_ENTRY_ORDER_ID });
    expect(exchange.getAlgoOrder).not.toHaveBeenCalled();
    expect((await readOrder(LIMIT_ENTRY_ORDER_ID)).status).toBe('CANCELED');
  });
});
