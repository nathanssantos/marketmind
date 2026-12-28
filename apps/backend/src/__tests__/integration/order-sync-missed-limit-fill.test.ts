import type { USDMClient, WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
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
  cancelAlgoOrder: ({ algoId }: { algoId: number }) => algoOrderBook.client.cancelAlgoOrder(String(algoId)),
};
const algoOrderBook = createFakeFuturesExchange();
const mockEmitOrderCancelled = vi.fn();

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => exchange),
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/user-stream/handle-pending-fill', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/handle-pending-fill')>();
  return { handlePendingFill: vi.fn(actual.handlePendingFill) };
});

vi.mock('../../services/binance-time-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-time-sync')>()),
  getBinanceTimeOffset: vi.fn(() => 0),
}));

vi.mock('../../services/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({
    getSymbolFilters: vi.fn().mockResolvedValue(new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]])),
  })),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: (...args: unknown[]) => mockEmitOrderCancelled(...args),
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

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

import { getBinanceTimeOffset } from '../../services/binance-time-sync';
import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { logger } from '../../services/logger';
import { OrderSyncService } from '../../services/order-sync';
import { positionSyncService } from '../../services/position-sync';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handlePendingFill } from '../../services/user-stream/handle-pending-fill';

const SYMBOL = 'BTCUSDT';
const ENTRY_ORDER_ID = 912345670000;
const LIMIT_PRICE = '49300';
const QUANTITY = '0.003';
const PARTLY_FILLED_QUANTITY = '0.001';
const QUANTITY_LEFT_BY_THE_FIRST_PART = '0.002';
const QUANTITY_OF_TWO_PARTS = '0.002';
const SECOND_OF_TWO_PARTS = '0.001';
const FILL_PRICE = '49290.5';
const ENTRY_FEE = '0.02957430';
const COMMISSION_ASSET = 'USDT';
const ATTACHED_STOP_LOSS = '48000';
const LEVERAGE = 10;
const ONE_MINUTE_MS = 60_000;
const ONE_HOUR_MS = 3_600_000;
const STOP_LOSS_OF_THE_ADD = '48500';
const EXCHANGE_TIME = 1_782_000_000_000;

const QUANTITY_BEFORE_THE_ADD = '0.002';
const QUANTITY_AFTER_THE_ADD = '0.005';
const ENTRY_PRICE_BEFORE_THE_ADD = '50000';
const ENTRY_PRICE_AFTER_THE_ADD = '49574.3';

type TestWallet = Awaited<ReturnType<typeof createTestWallet>>;

const orderOnExchange = (status: string, executedQty: string) => ({
  orderId: ENTRY_ORDER_ID,
  symbol: SYMBOL,
  status,
  side: 'BUY',
  type: 'LIMIT',
  price: LIMIT_PRICE,
  origQty: QUANTITY,
  executedQty,
  avgPrice: parseFloat(executedQty) > 0 ? FILL_PRICE : '0',
  updateTime: Date.now() - ONE_MINUTE_MS,
});

const letTheExchangeReportTheOrderAs = (status: string, executedQty: string): void => {
  exchange.getOrder.mockResolvedValue(orderOnExchange(status, executedQty));
};

const letTheExchangeHoldAPosition = (quantity: string, entryPrice: string): void => {
  exchange.getPositionsV3.mockResolvedValue([{
    symbol: SYMBOL,
    positionSide: 'BOTH',
    positionAmt: quantity,
    entryPrice,
    breakEvenPrice: entryPrice,
    markPrice: entryPrice,
    unRealizedProfit: '0',
    liquidationPrice: '41200.5',
    isolatedMargin: '0',
    notional: '147.9',
    isolatedWallet: '0',
    updateTime: EXCHANGE_TIME,
  }]);
  exchange.getAccountTrades.mockImplementation(async ({ orderId }: { orderId: number }) =>
    orderId === ENTRY_ORDER_ID
      ? [{ symbol: SYMBOL, orderId, side: 'BUY', price: FILL_PRICE, qty: quantity, commission: ENTRY_FEE, commissionAsset: COMMISSION_ASSET, realizedPnl: '0', time: EXCHANGE_TIME }]
      : []);
};

const connectUserStream = (walletId: string): void => {
  binanceFuturesUserStreamService.connections.set(walletId, {
    wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
    apiClient: exchange as unknown as USDMClient,
  });
};

const createLiveFuturesWallet = async (): Promise<TestWallet> => {
  const { user } = await createAuthenticatedUser();
  return createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
};

const placeLimitOrder = async (wallet: TestWallet): Promise<void> => {
  await createTestOrder({
    userId: wallet.userId,
    walletId: wallet.id,
    orderId: String(ENTRY_ORDER_ID),
    symbol: SYMBOL,
    side: 'BUY',
    type: 'LIMIT',
    price: LIMIT_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
};

const placeLimitEntry = async (wallet: TestWallet, restingQuantity: string = QUANTITY): Promise<string> => {
  await placeLimitOrder(wallet);
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: LIMIT_PRICE,
    limitEntryPrice: LIMIT_PRICE,
    quantity: restingQuantity,
    entryOrderId: String(ENTRY_ORDER_ID),
    entryOrderType: 'LIMIT',
    stopLoss: ATTACHED_STOP_LOSS,
    status: 'pending',
    openedAt: new Date(EXCHANGE_TIME),
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
  return executionId;
};

const openPositionWithLinkedStop = async (wallet: TestWallet, quantity: string, entryPrice: string) => {
  const stopOrder = algoOrderBook.placeAlgoOrder({
    symbol: SYMBOL,
    side: 'SELL',
    type: 'STOP_MARKET',
    triggerPrice: ATTACHED_STOP_LOSS,
    quantity,
    reduceOnly: true,
  });
  return createTestTradeExecution({
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice,
    quantity,
    stopLoss: ATTACHED_STOP_LOSS,
    stopLossAlgoId: stopOrder.algoId,
  });
};

const letTheStreamOpenTheFirstPart = async (wallet: TestWallet): Promise<void> => {
  await placeLimitEntry(wallet, QUANTITY_LEFT_BY_THE_FIRST_PART);
  const openPart = await openPositionWithLinkedStop(wallet, PARTLY_FILLED_QUANTITY, FILL_PRICE);
  await getTestDatabase()
    .update(tradeExecutions)
    .set({ entryOrderId: String(ENTRY_ORDER_ID), entryOrderType: 'LIMIT' })
    .where(eq(tradeExecutions.id, openPart.id));
};

const letTheOrderSettleWithItsEntryStillPending = async (): Promise<void> => {
  const database = getTestDatabase();
  await database.update(orders).set({ status: 'FILLED' }).where(eq(orders.orderId, String(ENTRY_ORDER_ID)));
  await database.update(tradeExecutions).set({ createdAt: new Date(Date.now() - ONE_HOUR_MS) }).where(eq(tradeExecutions.status, 'pending'));
};

const readOrderStatus = async (): Promise<string> => {
  const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, String(ENTRY_ORDER_ID)));
  if (!order) throw new Error('Entry order row not found');
  return order.status;
};

const readExecutionsOf = async (walletId: string) =>
  getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));

const syncOrdersOf = async (wallet: TestWallet): Promise<void> => {
  const debouncedUpdates: Array<Parameters<typeof binanceFuturesUserStreamService.scheduleDebouncedSlTpUpdate>> = [];
  vi.spyOn(binanceFuturesUserStreamService, 'scheduleDebouncedSlTpUpdate').mockImplementation((...scheduled) => {
    debouncedUpdates.push(scheduled);
  });
  const results = await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
  if (!results.some((result) => result.walletId === wallet.id && result.synced)) throw new Error('Wallet was not synced');
  for (const [executionId, walletId, symbol] of debouncedUpdates) {
    await executeDebouncedSlTpUpdate(binanceFuturesUserStreamService, executionId, walletId, symbol);
  }
};

const describeWallet = async (wallet: TestWallet) => {
  const executions = await readExecutionsOf(wallet.id);
  const stopsOnExchange = algoOrderBook.openAlgoOrders('STOP_MARKET');
  return {
    orderStatus: await readOrderStatus(),
    executions: executions
      .map((execution) => ({
        status: execution.status ?? '',
        quantity: parseFloat(execution.quantity),
        entryPrice: parseFloat(execution.entryPrice),
        entryFee: parseFloat(execution.entryFee ?? '0'),
        linksAStopOnExchange: stopsOnExchange.some((stop) => stop.algoId === execution.stopLossAlgoId),
      }))
      .sort((first, second) => first.status.localeCompare(second.status)),
    stopsOnExchange: stopsOnExchange.map((stop) => ({ side: stop.side, reduceOnly: stop.reduceOnly, quantity: parseFloat(stop.quantity), triggerPrice: parseFloat(stop.triggerPrice ?? '0') })),
  };
};

const oneStopFor = (quantity: string) => [
  { side: 'SELL', reduceOnly: true, quantity: parseFloat(quantity), triggerPrice: parseFloat(ATTACHED_STOP_LOSS) },
];

describe('order sync of a LIMIT entry whose fill the stream missed', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    algoOrderBook.reset();
    vi.mocked(getBinanceTimeOffset).mockReturnValue(0);
    exchange.getOpenAlgoOrders.mockImplementation(async () =>
      (await algoOrderBook.client.getOpenAlgoOrders()).map((order) => ({ ...order, algoId: Number(order.algoId), orderType: order.type })));
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getPositionsV3.mockResolvedValue([]);
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [] });
  });

  afterEach(() => {
    binanceFuturesUserStreamService.connections.clear();
    vi.restoreAllMocks();
  });

  describe('a new entry', () => {
    it('opens with its fill price, fee and stop when the order filled and the stream is connected', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus: 'FILLED',
        executions: [{ status: 'open', quantity: parseFloat(QUANTITY), entryPrice: parseFloat(FILL_PRICE), entryFee: parseFloat(ENTRY_FEE), linksAStopOnExchange: true }],
        stopsOnExchange: oneStopFor(QUANTITY),
      });
    });

    it('stays pending while the ordered size is not stored, and opens once it is', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      const storeOrderedSize = (origQty: string | null) => getTestDatabase().update(orders).set({ origQty }).where(eq(orders.orderId, String(ENTRY_ORDER_ID)));
      await storeOrderedSize(null);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toMatchObject({ orderStatus: 'NEW', executions: [{ status: 'pending', quantity: parseFloat(QUANTITY) }], stopsOnExchange: [] });
      expect(handlePendingFill).not.toHaveBeenCalled();

      await storeOrderedSize(QUANTITY);
      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toMatchObject({ orderStatus: 'FILLED', executions: [{ status: 'open', quantity: parseFloat(QUANTITY) }], stopsOnExchange: oneStopFor(QUANTITY) });
    });

    it('opens with its fill price and stop, and no fee, when the wallet has no stream connection', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus: 'FILLED',
        executions: [{ status: 'open', quantity: parseFloat(QUANTITY), entryPrice: parseFloat(FILL_PRICE), entryFee: 0, linksAStopOnExchange: true }],
        stopsOnExchange: oneStopFor(QUANTITY),
      });
    });

    it.each(['CANCELED', 'EXPIRED'])('opens with what was executed, and a stop sized by it, when the order ended %s after a partial fill', async (finalStatus) => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs(finalStatus, PARTLY_FILLED_QUANTITY);
      letTheExchangeHoldAPosition(PARTLY_FILLED_QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus: 'FILLED',
        executions: [{ status: 'open', quantity: parseFloat(PARTLY_FILLED_QUANTITY), entryPrice: parseFloat(FILL_PRICE), entryFee: parseFloat(ENTRY_FEE), linksAStopOnExchange: true }],
        stopsOnExchange: oneStopFor(PARTLY_FILLED_QUANTITY),
      });
      expect(mockEmitOrderCancelled).not.toHaveBeenCalled();
    });

    it('only loses its pending rest when the stream had already opened the executed part and the order was then cancelled', async () => {
      const wallet = await createLiveFuturesWallet();
      await letTheStreamOpenTheFirstPart(wallet);
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('CANCELED', PARTLY_FILLED_QUANTITY);
      letTheExchangeHoldAPosition(PARTLY_FILLED_QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus: 'CANCELED',
        executions: [
          { status: 'cancelled', quantity: parseFloat(QUANTITY_LEFT_BY_THE_FIRST_PART), entryPrice: parseFloat(LIMIT_PRICE), entryFee: 0, linksAStopOnExchange: false },
          { status: 'open', quantity: parseFloat(PARTLY_FILLED_QUANTITY), entryPrice: parseFloat(FILL_PRICE), entryFee: 0, linksAStopOnExchange: true },
        ],
        stopsOnExchange: oneStopFor(PARTLY_FILLED_QUANTITY),
      });
      expect(handlePendingFill).not.toHaveBeenCalled();
    });

    it.each([
      { finalStatus: 'CANCELED', orderStatus: 'CANCELED' },
      { finalStatus: 'EXPIRED', orderStatus: 'EXPIRED' },
    ])('is cancelled when the order ended $finalStatus with nothing executed', async ({ finalStatus, orderStatus }) => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      letTheExchangeReportTheOrderAs(finalStatus, '0');

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus,
        executions: [{ status: 'cancelled', quantity: parseFloat(QUANTITY), entryPrice: parseFloat(LIMIT_PRICE), entryFee: 0, linksAStopOnExchange: false }],
        stopsOnExchange: [],
      });
      expect(handlePendingFill).not.toHaveBeenCalled();
    });

    it('stays pending with its order untouched when the activation does not open it', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      vi.mocked(handlePendingFill).mockImplementationOnce(async () => undefined);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus: 'NEW',
        executions: [{ status: 'pending', quantity: parseFloat(QUANTITY), entryPrice: parseFloat(LIMIT_PRICE), entryFee: 0, linksAStopOnExchange: false }],
        stopsOnExchange: [],
      });
    });

    it.each([
      { fillTime: 'is only now', millisecondsAhead: 0 },
      { fillTime: 'reads slightly in the future', millisecondsAhead: 2_000 },
    ])('is left to the stream while its fill time $fillTime, and opened by a later sync', async ({ millisecondsAhead }) => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      connectUserStream(wallet.id);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);
      exchange.getOrder.mockResolvedValue({ ...orderOnExchange('FILLED', QUANTITY), updateTime: Date.now() + millisecondsAhead });

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus: 'NEW',
        executions: [{ status: 'pending', quantity: parseFloat(QUANTITY), entryPrice: parseFloat(LIMIT_PRICE), entryFee: 0, linksAStopOnExchange: false }],
        stopsOnExchange: [],
      });

      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      await syncOrdersOf(wallet);

      const recovered = await describeWallet(wallet);
      expect(recovered.executions.map((execution) => execution.status)).toEqual(['open']);
      expect(recovered.stopsOnExchange).toEqual(oneStopFor(QUANTITY));
    });

    it.each([
      { localClock: 'an hour behind', serverTimeOffset: ONE_HOUR_MS, fillAge: ONE_MINUTE_MS, status: 'open' },
      { localClock: 'an hour ahead', serverTimeOffset: -ONE_HOUR_MS, fillAge: 0, status: 'pending' },
    ])('is $status after a fill $fillAge ms old in exchange time when the local clock is $localClock', async ({ serverTimeOffset, fillAge, status }) => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      connectUserStream(wallet.id);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);
      vi.mocked(getBinanceTimeOffset).mockReturnValue(serverTimeOffset);
      exchange.getOrder.mockResolvedValue({ ...orderOnExchange('FILLED', QUANTITY), updateTime: Date.now() + serverTimeOffset - fillAge });

      await syncOrdersOf(wallet);

      expect((await describeWallet(wallet)).executions.map((execution) => execution.status)).toEqual([status]);
    });

    it('ends closed, with no stop on the exchange, when its position was already closed there', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitEntry(wallet);
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);

      await syncOrdersOf(wallet);
      await positionSyncService.syncWallet(wallet);

      const settled = await describeWallet(wallet);
      expect(settled.executions.map((execution) => execution.status)).toEqual(['closed']);
      expect(settled.stopsOnExchange).toEqual([]);
    });

    it('is still the only open execution after position sync has run', async () => {
      const wallet = await createLiveFuturesWallet();
      const executionId = await placeLimitEntry(wallet);
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);
      await positionSyncService.syncWallet(wallet);

      const openExecutions = await getTestDatabase()
        .select()
        .from(tradeExecutions)
        .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'open')));
      expect(openExecutions.map((execution) => execution.id)).toEqual([executionId]);
      expect((await describeWallet(wallet)).stopsOnExchange).toEqual(oneStopFor(QUANTITY));
    });
  });

  describe('an entry whose first part the stream had already opened', () => {
    const everythingOpened = {
      status: 'open',
      quantity: parseFloat(QUANTITY),
      entryPrice: parseFloat(FILL_PRICE),
      linksAStopOnExchange: true,
    };

    it.each([
      { stream: 'is connected again', connected: true },
      { stream: 'is still down', connected: false },
    ])('gets only the missing part, with one stop for the whole order, when the order filled and the stream $stream', async ({ connected }) => {
      const wallet = await createLiveFuturesWallet();
      await letTheStreamOpenTheFirstPart(wallet);
      if (connected) connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.orderStatus).toBe('FILLED');
      expect(summary.executions).toEqual([expect.objectContaining(everythingOpened)]);
      expect(summary.stopsOnExchange).toEqual(oneStopFor(QUANTITY));
    });

    it.each([
      { stream: 'is connected again', connected: true },
      { stream: 'is still down', connected: false },
    ])('counts the missing part once when position sync already took it and the stream $stream', async ({ connected }) => {
      const wallet = await createLiveFuturesWallet();
      await letTheStreamOpenTheFirstPart(wallet);
      if (connected) connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await positionSyncService.syncWallet(wallet);
      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.executions).toEqual([expect.objectContaining(everythingOpened)]);
      expect(summary.stopsOnExchange).toEqual(oneStopFor(QUANTITY));
    });

    it.each([
      { order: 'filled', finalStatus: 'FILLED', executed: QUANTITY, missingPart: QUANTITY_LEFT_BY_THE_FIRST_PART, stream: 'is connected again', connected: true },
      { order: 'filled', finalStatus: 'FILLED', executed: QUANTITY, missingPart: QUANTITY_LEFT_BY_THE_FIRST_PART, stream: 'is still down', connected: false },
      { order: 'ended early', finalStatus: 'CANCELED', executed: QUANTITY_OF_TWO_PARTS, missingPart: SECOND_OF_TWO_PARTS, stream: 'is connected again', connected: true },
      { order: 'ended early', finalStatus: 'CANCELED', executed: QUANTITY_OF_TWO_PARTS, missingPart: SECOND_OF_TWO_PARTS, stream: 'is still down', connected: false },
    ])('gets an independent stop for the missing part only when the order $order and the stream $stream', async ({ finalStatus, executed, missingPart, connected }) => {
      const wallet = await createLiveFuturesWallet();
      await letTheStreamOpenTheFirstPart(wallet);
      for (const stop of algoOrderBook.openAlgoOrders('STOP_MARKET')) {
        await createTestOrder({ userId: wallet.userId, walletId: wallet.id, orderId: stop.algoId, symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', price: stop.triggerPrice, origQty: stop.quantity, executedQty: '0', status: 'NEW' });
      }
      await getTestDatabase().update(tradeExecutions).set({ stopLoss: null, stopLossAlgoId: null }).where(eq(tradeExecutions.walletId, wallet.id));
      await getTestDatabase()
        .update(orders)
        .set({ protectionMode: 'INDEPENDENT', stopLossIntent: ATTACHED_STOP_LOSS })
        .where(eq(orders.orderId, String(ENTRY_ORDER_ID)));
      if (connected) connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs(finalStatus, executed);
      letTheExchangeHoldAPosition(executed, FILL_PRICE);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.executions.map(({ status, quantity }) => ({ status, quantity }))).toEqual([{ status: 'open', quantity: parseFloat(executed) }]);
      expect(summary.stopsOnExchange.map((stop) => stop.quantity).sort()).toEqual([
        parseFloat(PARTLY_FILLED_QUANTITY),
        parseFloat(missingPart),
      ]);
    });

    it('gets only the rest when the order is already stored as filled and its entry is still pending', async () => {
      const wallet = await createLiveFuturesWallet();
      await letTheStreamOpenTheFirstPart(wallet);
      await letTheOrderSettleWithItsEntryStillPending();
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.executions.map(({ status, quantity }) => [status, quantity])).toEqual([['open', parseFloat(QUANTITY)]]);
      expect(summary.stopsOnExchange).toEqual(oneStopFor(QUANTITY));
    });

    it.each([
      ['no quantity', null],
      ['a quantity that is not a number', 'unknown'],
    ])('opens nothing more and stays pending when the order is stored with %s', async (_stored, origQty) => {
      const wallet = await createLiveFuturesWallet();
      await letTheStreamOpenTheFirstPart(wallet);
      await getTestDatabase().update(orders).set({ origQty }).where(eq(orders.orderId, String(ENTRY_ORDER_ID)));
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, FILL_PRICE);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.orderStatus).toBe('NEW');
      expect(summary.executions.map(({ status, quantity }) => [status, quantity])).toEqual([
        ['open', parseFloat(PARTLY_FILLED_QUANTITY)],
        ['pending', parseFloat(QUANTITY_LEFT_BY_THE_FIRST_PART)],
      ]);
      expect(summary.stopsOnExchange).toEqual(oneStopFor(PARTLY_FILLED_QUANTITY));
    });

    it.each(['CANCELED', 'EXPIRED'])('gets the later part the stream missed when the rest ended %s', async (finalStatus) => {
      const wallet = await createLiveFuturesWallet();
      await letTheStreamOpenTheFirstPart(wallet);
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs(finalStatus, QUANTITY_OF_TWO_PARTS);
      letTheExchangeHoldAPosition(QUANTITY_OF_TWO_PARTS, FILL_PRICE);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.executions).toEqual([expect.objectContaining({ ...everythingOpened, quantity: parseFloat(QUANTITY_OF_TWO_PARTS) })]);
      expect(summary.stopsOnExchange).toEqual(oneStopFor(QUANTITY_OF_TWO_PARTS));
    });
  });

  describe('an order that is not the entry of a pending execution', () => {
    it('is marked filled and opens nothing', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitOrder(wallet);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({ orderStatus: 'FILLED', executions: [], stopsOnExchange: [] });
      expect(handlePendingFill).not.toHaveBeenCalled();
    });
  });

  describe('an add to an open position', () => {
    const placeLimitAdd = async (wallet: TestWallet, quantityOnTheOpenRow: string, entryPriceOnTheOpenRow: string) => {
      const openExecution = await openPositionWithLinkedStop(wallet, quantityOnTheOpenRow, entryPriceOnTheOpenRow);
      await placeLimitEntry(wallet);
      letTheExchangeReportTheOrderAs('FILLED', QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY_AFTER_THE_ADD, ENTRY_PRICE_AFTER_THE_ADD);
      return openExecution;
    };

    const onePositionOf = (entryFee: number) => ({
      orderStatus: 'FILLED',
      executions: [{
        status: 'open',
        quantity: parseFloat(QUANTITY_AFTER_THE_ADD),
        entryPrice: parseFloat(ENTRY_PRICE_AFTER_THE_ADD),
        entryFee,
        linksAStopOnExchange: true,
      }],
      stopsOnExchange: oneStopFor(QUANTITY_AFTER_THE_ADD),
    });

    it('merges into the open execution, with the fee and one stop for the new size, when the stream is connected', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      connectUserStream(wallet.id);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual(onePositionOf(parseFloat(ENTRY_FEE)));
    });

    it('merges what was executed, and marks the order filled, when the add ended CANCELED after a partial fill', async () => {
      const wallet = await createLiveFuturesWallet();
      await openPositionWithLinkedStop(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      await placeLimitEntry(wallet);
      connectUserStream(wallet.id);
      letTheExchangeReportTheOrderAs('CANCELED', PARTLY_FILLED_QUANTITY);
      letTheExchangeHoldAPosition(QUANTITY, ENTRY_PRICE_AFTER_THE_ADD);

      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual({
        orderStatus: 'FILLED',
        executions: [{
          status: 'open',
          quantity: parseFloat(QUANTITY),
          entryPrice: parseFloat(ENTRY_PRICE_AFTER_THE_ADD),
          entryFee: parseFloat(ENTRY_FEE),
          linksAStopOnExchange: true,
        }],
        stopsOnExchange: oneStopFor(QUANTITY),
      });
    });

    const giveTheAddItsOwnStop = async (): Promise<void> => {
      await getTestDatabase()
        .update(orders)
        .set({ protectionMode: 'INDEPENDENT', stopLossIntent: STOP_LOSS_OF_THE_ADD })
        .where(eq(orders.orderId, String(ENTRY_ORDER_ID)));
    };

    const stopsOfTheAdd = () =>
      algoOrderBook
        .openAlgoOrders('STOP_MARKET')
        .filter((stop) => parseFloat(stop.triggerPrice ?? '0') === parseFloat(STOP_LOSS_OF_THE_ADD))
        .map((stop) => ({ side: stop.side, reduceOnly: stop.reduceOnly, quantity: parseFloat(stop.quantity) }));

    const ownStopForTheAdd = [{ side: 'SELL', reduceOnly: true, quantity: parseFloat(QUANTITY) }];

    it('counts the fill once, with one stop for the new size, when position sync already took the new size', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      connectUserStream(wallet.id);

      await positionSyncService.syncWallet(wallet);
      await syncOrdersOf(wallet);

      expect(await describeWallet(wallet)).toEqual(onePositionOf(parseFloat(ENTRY_FEE)));
    });

    it('gets its own stop, sized by its fill, when its protection is independent and position sync already took the new size', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      await giveTheAddItsOwnStop();
      connectUserStream(wallet.id);

      await positionSyncService.syncWallet(wallet);
      await syncOrdersOf(wallet);

      expect(stopsOfTheAdd()).toEqual(ownStopForTheAdd);
    });

    it('counts the fill once when the wallet has no stream connection and the open row does not hold it yet', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.orderStatus).toBe('FILLED');
      expect(summary.executions).toEqual([expect.objectContaining({ status: 'open', quantity: parseFloat(QUANTITY_AFTER_THE_ADD), linksAStopOnExchange: true })]);
      expect(summary.stopsOnExchange).toEqual(oneStopFor(QUANTITY_AFTER_THE_ADD));
    });

    it('is counted once, with its own stop, when the open row already holds the fill and the wallet has no stream connection', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_AFTER_THE_ADD, ENTRY_PRICE_AFTER_THE_ADD);
      await giveTheAddItsOwnStop();

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.orderStatus).toBe('FILLED');
      expect(summary.executions).toEqual(onePositionOf(0).executions);
      expect(stopsOfTheAdd()).toEqual(ownStopForTheAdd);
    });

    it('warns once while the exchange reports no position to size the add by', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      await giveTheAddItsOwnStop();
      exchange.getPositionsV3.mockResolvedValue([]);

      await syncOrdersOf(wallet);
      await syncOrdersOf(wallet);

      const warningsAboutTheAdd = vi.mocked(logger.warn).mock.calls.filter(([details]) => (details as { orderId?: string }).orderId === String(ENTRY_ORDER_ID));
      expect(warningsAboutTheAdd.map(([details]) => details)).toEqual([
        { walletId: wallet.id, symbol: SYMBOL, orderId: String(ENTRY_ORDER_ID), ownStopNotPlaced: true },
      ]);
    });

    it('stays pending when the position on the exchange could not be read', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      connectUserStream(wallet.id);
      exchange.getPositionsV3.mockRejectedValue(new Error('position read failed'));

      await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });

      const summary = await describeWallet(wallet);
      expect(summary.orderStatus).toBe('NEW');
      expect(summary.executions.map(({ status, quantity }) => ({ status, quantity }))).toEqual([
        { status: 'open', quantity: parseFloat(QUANTITY_BEFORE_THE_ADD) },
        { status: 'pending', quantity: parseFloat(QUANTITY) },
      ]);
    });

    it('is merged into a short position, whose size the exchange reports as negative', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      await getTestDatabase().update(tradeExecutions).set({ side: 'SHORT', stopLoss: null, stopLossAlgoId: null }).where(eq(tradeExecutions.walletId, wallet.id));
      algoOrderBook.reset();
      letTheExchangeHoldAPosition(`-${QUANTITY_AFTER_THE_ADD}`, ENTRY_PRICE_AFTER_THE_ADD);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.orderStatus).toBe('FILLED');
      expect(summary.executions.map(({ status, quantity }) => ({ status, quantity }))).toEqual([{ status: 'open', quantity: parseFloat(QUANTITY_AFTER_THE_ADD) }]);
    });

    it('stays pending when the exchange reports no position to size the add by', async () => {
      const wallet = await createLiveFuturesWallet();
      await placeLimitAdd(wallet, QUANTITY_BEFORE_THE_ADD, ENTRY_PRICE_BEFORE_THE_ADD);
      connectUserStream(wallet.id);
      exchange.getPositionsV3.mockResolvedValue([]);

      await syncOrdersOf(wallet);

      const summary = await describeWallet(wallet);
      expect(summary.orderStatus).toBe('NEW');
      expect(summary.executions.map((execution) => execution.status).sort()).toEqual(['open', 'pending']);
      expect(handlePendingFill).not.toHaveBeenCalled();
    });
  });
});
