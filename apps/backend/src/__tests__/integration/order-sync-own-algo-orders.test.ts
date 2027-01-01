import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { orders, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const mockGetPositions = vi.fn();
const mockGetOpenOrders = vi.fn();
const mockGetOrder = vi.fn();
const mockEmitRiskAlert = vi.fn();
const mockGetSymbolFilters = vi.fn();
const algoOrderBook = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/binance/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({
    getOrder: (...args: unknown[]) => mockGetOrder(...args),
    getAlgoOrder: async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus: 'CANCELED', updateTime: Date.now() }),
  })),
  getOpenAlgoOrders: () => algoOrderBook.client.getOpenAlgoOrders(),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
}));

vi.mock('../../services/binance/binance-futures-orders', () => ({
  getOpenOrders: (...args: unknown[]) => mockGetOpenOrders(...args),
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({
    getSymbolFilters: (...args: unknown[]) => mockGetSymbolFilters(...args),
  })),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitRiskAlert: mockEmitRiskAlert,
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitPositionUpdate: vi.fn(),
  })),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { logger } from '../../logging/logger';
import { OrderSyncService } from '../../services/order-sync/order-sync';

const SYMBOL = 'BTCUSDT';
const OTHER_SYMBOL = 'ETHUSDT';
const SYMBOL_TICK_SIZE = 0.1;
const SYNC_SUMMARY_LOG = '[OrderSync] Sync found issues';
const ORDER_QUANTITY = '0.01';

const PENDING_ENTRY_TRIGGER_PRICE = '52000';
const VANISHED_STOP_LOSS_ALGO_ID = '3000000400';

const STOP_LOSS_AS_REQUESTED = '49123.456789';
const STOP_LOSS_AS_STORED = '49123.45678900';
const STOP_LOSS_ON_EXCHANGE = '49123.50';
const TAKE_PROFIT_AS_REQUESTED = '51234.567891';
const TAKE_PROFIT_AS_STORED = '51234.56789100';
const TAKE_PROFIT_ON_EXCHANGE = '51234.60';
const STOP_LOSS_MOVED_ON_EXCHANGE = '48000';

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

const placeEntryOrderOnExchange = () =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', triggerPrice: PENDING_ENTRY_TRIGGER_PRICE, quantity: ORDER_QUANTITY });

const placeStopLossOnExchange = (triggerPrice: string) =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice, quantity: ORDER_QUANTITY, reduceOnly: true });

const placeTakeProfitOnExchange = (triggerPrice: string) =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice, quantity: ORDER_QUANTITY, reduceOnly: true });

const placeUntrackedStopOnExchange = (symbol: string, triggerPrice: string) =>
  algoOrderBook.placeAlgoOrder({ symbol, side: 'SELL', type: 'STOP_MARKET', triggerPrice, quantity: ORDER_QUANTITY, reduceOnly: true });

const algoOrderIdsOnExchange = (): string[] =>
  [...algoOrderBook.openAlgoOrders('STOP_MARKET'), ...algoOrderBook.openAlgoOrders('TAKE_PROFIT_MARKET')].map((order) => order.algoId);

const createPendingConditionalEntry = async (userId: string, walletId: string) => {
  const entryOrder = placeEntryOrderOnExchange();
  await createTestOrder({
    userId,
    walletId,
    orderId: entryOrder.algoId,
    symbol: SYMBOL,
    side: 'BUY',
    type: 'STOP_MARKET',
    price: PENDING_ENTRY_TRIGGER_PRICE,
    origQty: ORDER_QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId,
    walletId,
    symbol: SYMBOL,
    side: 'LONG',
    entryOrderId: entryOrder.algoId,
    entryOrderType: 'STOP_MARKET',
    entryPrice: PENDING_ENTRY_TRIGGER_PRICE,
    limitEntryPrice: PENDING_ENTRY_TRIGGER_PRICE,
    quantity: ORDER_QUANTITY,
    status: 'pending',
    openedAt: new Date(),
    marketType: 'FUTURES',
    leverage: 10,
  });
  return { executionId, entryAlgoId: entryOrder.algoId };
};

const openPositionOnExchange = () => [{ symbol: SYMBOL, positionAmt: ORDER_QUANTITY }];

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const readOrder = async (orderId: string) => {
  const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
  if (!order) throw new Error(`Order ${orderId} not found`);
  return order;
};

const syncOnlyWallet = async (options: { autoCancelOrphans: boolean }) => {
  const results = await new OrderSyncService().runOnce({ ...options, autoFixMismatches: true });
  const [result] = results;
  if (!result || results.length !== 1) throw new Error(`Expected one synced wallet, got ${results.length}`);
  return result;
};

describe('order sync of a live futures wallet', () => {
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
    mockGetPositions.mockResolvedValue([]);
    mockGetOpenOrders.mockResolvedValue([]);
    mockGetSymbolFilters.mockResolvedValue(new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: SYMBOL_TICK_SIZE }]]));
  });

  describe('with a pending conditional entry order', () => {
    it('does not report the entry order as an orphan', async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      await createPendingConditionalEntry(user.id, wallet.id);

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      expect(result.synced).toBe(true);
      expect(result.orphanOrders).toEqual([]);
      expect(mockEmitRiskAlert).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalledWith(expect.anything(), SYNC_SUMMARY_LOG);
    });

    it('leaves the entry order on the exchange when cancelling orphans is on', async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      const { executionId, entryAlgoId } = await createPendingConditionalEntry(user.id, wallet.id);

      const result = await syncOnlyWallet({ autoCancelOrphans: true });

      expect(algoOrderIdsOnExchange()).toEqual([entryAlgoId]);
      expect(result.cancelledOrphans).toBe(0);
      expect((await readExecution(executionId)).status).toBe('pending');
      expect((await readOrder(entryAlgoId)).status).toBe('NEW');
    });

    it('still reports an algo order that no execution refers to and takes it off the exchange', async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      const { entryAlgoId } = await createPendingConditionalEntry(user.id, wallet.id);
      const untrackedOrder = placeUntrackedStopOnExchange(OTHER_SYMBOL, '2900');

      const result = await syncOnlyWallet({ autoCancelOrphans: true });

      expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([untrackedOrder.algoId]);
      expect(result.cancelledOrphans).toBe(1);
      expect(algoOrderIdsOnExchange()).toEqual([entryAlgoId]);
    });

    it.each([
      { origin: 'was placed by hand on the exchange', clientAlgoId: 'web_a1B2c3D4e5F6' },
      { origin: 'has a client id the exchange does not report', clientAlgoId: '' },
    ])('reports an orphan that $origin and leaves it on the exchange, next to an orphan of the app that it takes off', async ({ clientAlgoId }) => {
      await createLiveFuturesWallet();
      const orphanOfTheApp = placeUntrackedStopOnExchange(OTHER_SYMBOL, '2900');
      const foreignOrphan = algoOrderBook.placeAlgoOrder({ symbol: OTHER_SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: '2800', quantity: ORDER_QUANTITY, reduceOnly: true, clientAlgoId });

      const result = await syncOnlyWallet({ autoCancelOrphans: true });

      expect(algoOrderIdsOnExchange()).toEqual([foreignOrphan.algoId]);
      expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([orphanOfTheApp.algoId, foreignOrphan.algoId]);
      expect(result.cancelledOrphans).toBe(1);
    });

    it('does not adopt the entry order as the stop loss of an open position on the same symbol', async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      await createPendingConditionalEntry(user.id, wallet.id);
      const openExecution = await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'LONG',
        stopLoss: '48500',
        stopLossAlgoId: VANISHED_STOP_LOSS_ALGO_ID,
      });
      mockGetPositions.mockResolvedValue(openPositionOnExchange());

      await syncOnlyWallet({ autoCancelOrphans: false });

      const execution = await readExecution(openExecution.id);
      expect(execution.stopLossAlgoId).toBeNull();
      expect(execution.stopLoss).toBeNull();
    });
  });

  describe('with an open position protected by a stop loss and a take profit', () => {
    const createProtectedPosition = async (stopLossOnExchange: string) => {
      const { user, wallet } = await createLiveFuturesWallet();
      const stopLossOrder = placeStopLossOnExchange(stopLossOnExchange);
      const takeProfitOrder = placeTakeProfitOnExchange(TAKE_PROFIT_ON_EXCHANGE);
      const execution = await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'LONG',
        stopLoss: STOP_LOSS_AS_REQUESTED,
        stopLossAlgoId: stopLossOrder.algoId,
        takeProfit: TAKE_PROFIT_AS_REQUESTED,
        takeProfitAlgoId: takeProfitOrder.algoId,
      });
      mockGetPositions.mockResolvedValue(openPositionOnExchange());
      return { execution, stopLossAlgoId: stopLossOrder.algoId, takeProfitAlgoId: takeProfitOrder.algoId };
    };

    it('changes nothing when both orders sit on the exchange at the tick their stored prices round to', async () => {
      const { execution: before, stopLossAlgoId, takeProfitAlgoId } = await createProtectedPosition(STOP_LOSS_ON_EXCHANGE);

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      expect(result.orphanOrders).toEqual([]);
      expect(result.mismatchedOrders).toEqual([]);
      expect(result.fixedOrders).toEqual([]);
      expect(logger.warn).not.toHaveBeenCalledWith(expect.anything(), SYNC_SUMMARY_LOG);

      const after = await readExecution(before.id);
      expect(after.stopLoss).toBe(STOP_LOSS_AS_STORED);
      expect(after.stopLossAlgoId).toBe(stopLossAlgoId);
      expect(after.takeProfit).toBe(TAKE_PROFIT_AS_STORED);
      expect(after.takeProfitAlgoId).toBe(takeProfitAlgoId);
      expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    });

    it('takes the exchange trigger price and names the change when the stop loss sits at another tick', async () => {
      const { execution: before, stopLossAlgoId, takeProfitAlgoId } = await createProtectedPosition(STOP_LOSS_MOVED_ON_EXCHANGE);

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      const stopLossPriceChange = {
        executionId: before.id,
        symbol: SYMBOL,
        field: 'stopLoss',
        oldAlgoId: stopLossAlgoId,
        newAlgoId: stopLossAlgoId,
        oldTriggerPrice: STOP_LOSS_AS_STORED,
        newTriggerPrice: STOP_LOSS_MOVED_ON_EXCHANGE,
      };
      expect(result.fixedOrders).toEqual([stopLossPriceChange]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ walletId: before.walletId, fixedOrders: 1, fixedOrderDetails: [stopLossPriceChange] }),
        SYNC_SUMMARY_LOG,
      );

      const after = await readExecution(before.id);
      expect(parseFloat(after.stopLoss ?? '')).toBe(parseFloat(STOP_LOSS_MOVED_ON_EXCHANGE));
      expect(after.stopLossAlgoId).toBe(stopLossAlgoId);
      expect(after.stopLossOrderId).toBeNull();
      expect(after.takeProfit).toBe(TAKE_PROFIT_AS_STORED);
      expect(after.takeProfitAlgoId).toBe(takeProfitAlgoId);
      expect(after.status).toBe('open');
    });

    it('names each orphan in the summary log', async () => {
      await createProtectedPosition(STOP_LOSS_ON_EXCHANGE);
      const untrackedOrder = placeUntrackedStopOnExchange(SYMBOL, '47000');

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([untrackedOrder.algoId]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          orphanOrders: 1,
          orphanOrderDetails: [expect.objectContaining({ algoId: untrackedOrder.algoId, symbol: SYMBOL, type: 'STOP_MARKET', hasPositionOnExchange: true })],
        }),
        SYNC_SUMMARY_LOG,
      );
    });
  });
});
