import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { orders, tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrder } from '../../exchange/futures-client';
import { generateEntityId } from '../../utils/id';

const mockGetOpenAlgoOrders = vi.fn();
const mockGetPositions = vi.fn();
const mockGetOpenOrders = vi.fn();
const mockGetOrder = vi.fn();
const mockCancelProtectionOrder = vi.fn();
const mockEmitRiskAlert = vi.fn();
const mockGetSymbolFilters = vi.fn();

vi.mock('../../services/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({ getOrder: (...args: unknown[]) => mockGetOrder(...args) })),
  getOpenAlgoOrders: (...args: unknown[]) => mockGetOpenAlgoOrders(...args),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
}));

vi.mock('../../services/binance-futures-orders', () => ({
  getOpenOrders: (...args: unknown[]) => mockGetOpenOrders(...args),
}));

vi.mock('../../services/protection-orders', () => ({
  cancelProtectionOrder: (...args: unknown[]) => mockCancelProtectionOrder(...args),
}));

vi.mock('../../services/min-notional-filter', () => ({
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

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { logger } from '../../services/logger';
import { OrderSyncService } from '../../services/order-sync';

const SYMBOL = 'BTCUSDT';
const SYMBOL_TICK_SIZE = 0.1;
const SYNC_SUMMARY_LOG = '[OrderSync] Sync found issues';

const PENDING_ENTRY_ALGO_ID = '3000000411';
const PENDING_ENTRY_TRIGGER_PRICE = '52000';
const UNTRACKED_ALGO_ID = '3000000999';
const STOP_LOSS_ALGO_ID = '3000000501';
const TAKE_PROFIT_ALGO_ID = '3000000502';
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

const createPendingConditionalEntry = async (userId: string, walletId: string) => {
  await createTestOrder({
    userId,
    walletId,
    orderId: PENDING_ENTRY_ALGO_ID,
    symbol: SYMBOL,
    side: 'BUY',
    type: 'STOP_MARKET',
    price: PENDING_ENTRY_TRIGGER_PRICE,
    origQty: '0.01',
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
    entryOrderId: PENDING_ENTRY_ALGO_ID,
    entryOrderType: 'STOP_MARKET',
    entryPrice: PENDING_ENTRY_TRIGGER_PRICE,
    limitEntryPrice: PENDING_ENTRY_TRIGGER_PRICE,
    quantity: '0.01',
    status: 'pending',
    openedAt: new Date(),
    marketType: 'FUTURES',
    leverage: 10,
  });
  return executionId;
};

const exchangeAlgoOrder = (overrides: Partial<FuturesAlgoOrder>): FuturesAlgoOrder => ({
  algoId: PENDING_ENTRY_ALGO_ID,
  clientAlgoId: 'client-algo-id',
  symbol: SYMBOL,
  side: 'BUY',
  positionSide: 'BOTH',
  type: 'STOP_MARKET',
  quantity: '0.01',
  triggerPrice: PENDING_ENTRY_TRIGGER_PRICE,
  algoStatus: 'NEW',
  reduceOnly: false,
  closePosition: false,
  createTime: Date.now(),
  updateTime: Date.now(),
  ...overrides,
});

const pendingEntryOnExchange = () => exchangeAlgoOrder({});

const stopLossOnExchange = (triggerPrice: string) =>
  exchangeAlgoOrder({ algoId: STOP_LOSS_ALGO_ID, side: 'SELL', type: 'STOP_MARKET', triggerPrice, reduceOnly: true });

const takeProfitOnExchange = (triggerPrice: string) =>
  exchangeAlgoOrder({ algoId: TAKE_PROFIT_ALGO_ID, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice, reduceOnly: true });

const openPositionOnExchange = () => [{ symbol: SYMBOL, positionAmt: '0.01' }];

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
    mockGetOpenAlgoOrders.mockResolvedValue([]);
    mockGetPositions.mockResolvedValue([]);
    mockGetOpenOrders.mockResolvedValue([]);
    mockCancelProtectionOrder.mockResolvedValue(true);
    mockGetSymbolFilters.mockResolvedValue(new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: SYMBOL_TICK_SIZE }]]));
  });

  describe('with a pending conditional entry order', () => {
    it('does not report the entry order as an orphan', async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      await createPendingConditionalEntry(user.id, wallet.id);
      mockGetOpenAlgoOrders.mockResolvedValue([pendingEntryOnExchange()]);

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      expect(result.synced).toBe(true);
      expect(result.orphanOrders).toEqual([]);
      expect(mockEmitRiskAlert).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalledWith(expect.anything(), SYNC_SUMMARY_LOG);
    });

    it('does not cancel the entry order when cancelling orphans is on', async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      const executionId = await createPendingConditionalEntry(user.id, wallet.id);
      mockGetOpenAlgoOrders.mockResolvedValue([pendingEntryOnExchange()]);

      const result = await syncOnlyWallet({ autoCancelOrphans: true });

      expect(mockCancelProtectionOrder).not.toHaveBeenCalled();
      expect(result.cancelledOrphans).toBe(0);
      expect((await readExecution(executionId)).status).toBe('pending');
      expect((await readOrder(PENDING_ENTRY_ALGO_ID)).status).toBe('NEW');
    });

    it('still reports and cancels an algo order that no execution refers to', async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      await createPendingConditionalEntry(user.id, wallet.id);
      mockGetOpenAlgoOrders.mockResolvedValue([
        pendingEntryOnExchange(),
        exchangeAlgoOrder({ algoId: UNTRACKED_ALGO_ID, symbol: 'ETHUSDT', side: 'SELL', triggerPrice: '2900', reduceOnly: true }),
      ]);

      const result = await syncOnlyWallet({ autoCancelOrphans: true });

      expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([UNTRACKED_ALGO_ID]);
      expect(result.cancelledOrphans).toBe(1);
      expect(mockCancelProtectionOrder).toHaveBeenCalledTimes(1);
      expect(mockCancelProtectionOrder).toHaveBeenCalledWith(expect.objectContaining({ algoId: UNTRACKED_ALGO_ID, symbol: 'ETHUSDT' }));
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
      mockGetOpenAlgoOrders.mockResolvedValue([pendingEntryOnExchange()]);
      mockGetPositions.mockResolvedValue(openPositionOnExchange());

      await syncOnlyWallet({ autoCancelOrphans: false });

      const execution = await readExecution(openExecution.id);
      expect(execution.stopLossAlgoId).toBeNull();
      expect(execution.stopLoss).toBeNull();
    });
  });

  describe('with an open position protected by a stop loss and a take profit', () => {
    const createProtectedPosition = async () => {
      const { user, wallet } = await createLiveFuturesWallet();
      const execution = await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'LONG',
        stopLoss: STOP_LOSS_AS_REQUESTED,
        stopLossAlgoId: STOP_LOSS_ALGO_ID,
        takeProfit: TAKE_PROFIT_AS_REQUESTED,
        takeProfitAlgoId: TAKE_PROFIT_ALGO_ID,
      });
      mockGetPositions.mockResolvedValue(openPositionOnExchange());
      return execution;
    };

    it('changes nothing when both orders sit on the exchange at the tick their stored prices round to', async () => {
      const before = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([
        stopLossOnExchange(STOP_LOSS_ON_EXCHANGE),
        takeProfitOnExchange(TAKE_PROFIT_ON_EXCHANGE),
      ]);

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      expect(result.orphanOrders).toEqual([]);
      expect(result.mismatchedOrders).toEqual([]);
      expect(result.fixedOrders).toEqual([]);
      expect(logger.warn).not.toHaveBeenCalledWith(expect.anything(), SYNC_SUMMARY_LOG);

      const after = await readExecution(before.id);
      expect(after.stopLoss).toBe(STOP_LOSS_AS_STORED);
      expect(after.stopLossAlgoId).toBe(STOP_LOSS_ALGO_ID);
      expect(after.takeProfit).toBe(TAKE_PROFIT_AS_STORED);
      expect(after.takeProfitAlgoId).toBe(TAKE_PROFIT_ALGO_ID);
      expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    });

    it('takes the exchange trigger price and names the change when the stop loss sits at another tick', async () => {
      const before = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([
        stopLossOnExchange(STOP_LOSS_MOVED_ON_EXCHANGE),
        takeProfitOnExchange(TAKE_PROFIT_ON_EXCHANGE),
      ]);

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      const stopLossPriceChange = {
        executionId: before.id,
        symbol: SYMBOL,
        field: 'stopLoss',
        oldAlgoId: STOP_LOSS_ALGO_ID,
        newAlgoId: STOP_LOSS_ALGO_ID,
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
      expect(after.stopLossAlgoId).toBe(STOP_LOSS_ALGO_ID);
      expect(after.stopLossOrderId).toBeNull();
      expect(after.takeProfit).toBe(TAKE_PROFIT_AS_STORED);
      expect(after.takeProfitAlgoId).toBe(TAKE_PROFIT_ALGO_ID);
      expect(after.status).toBe('open');
    });

    it('names each orphan in the summary log', async () => {
      await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([
        stopLossOnExchange(STOP_LOSS_ON_EXCHANGE),
        takeProfitOnExchange(TAKE_PROFIT_ON_EXCHANGE),
        exchangeAlgoOrder({ algoId: UNTRACKED_ALGO_ID, side: 'SELL', triggerPrice: '47000', reduceOnly: true }),
      ]);

      const result = await syncOnlyWallet({ autoCancelOrphans: false });

      expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([UNTRACKED_ALGO_ID]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          orphanOrders: 1,
          orphanOrderDetails: [expect.objectContaining({ algoId: UNTRACKED_ALGO_ID, symbol: SYMBOL, type: 'STOP_MARKET', hasPositionOnExchange: true })],
        }),
        SYNC_SUMMARY_LOG,
      );
    });
  });
});
