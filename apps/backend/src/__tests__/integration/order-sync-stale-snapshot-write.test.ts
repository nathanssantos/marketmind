import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrder } from '../../exchange/futures-client';

const mockGetOpenAlgoOrders = vi.fn();
const mockGetPositions = vi.fn();
const mockGetOpenOrders = vi.fn();
const mockGetOrder = vi.fn();

vi.mock('../../services/binance/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({
    getOrder: (...args: unknown[]) => mockGetOrder(...args),
    getAlgoOrder: async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus: 'CANCELED', updateTime: Date.now() }),
  })),
  getOpenAlgoOrders: (...args: unknown[]) => mockGetOpenAlgoOrders(...args),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
}));

vi.mock('../../services/binance/binance-futures-orders', () => ({
  getOpenOrders: (...args: unknown[]) => mockGetOpenOrders(...args),
}));

vi.mock('../../services/protection/protection-orders', () => ({
  cancelProtectionOrder: vi.fn(),
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({ getSymbolFilters: vi.fn().mockResolvedValue(new Map()) })),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitRiskAlert: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitPositionUpdate: vi.fn(),
  })),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { clearProtectionOrderIds, updateProtectionOrderId } from '../../services/executions/execution-manager';
import { logger } from '../../logging/logger';
import { OrderSyncService } from '../../services/order-sync/order-sync';

const SYMBOL = 'BTCUSDT';
const FIX_SKIPPED_LOG = '[OrderSync] Protection changed since the snapshot — fix skipped';

const STOP_LOSS_ALGO_ID_AT_SNAPSHOT = '3000000501';
const STOP_LOSS_ALGO_ID_AFTER_THE_MOVE = '3000000601';
const OTHER_STOP_ALGO_ID_ON_THE_SYMBOL = '3000000701';
const TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT = '3000000502';
const TAKE_PROFIT_ALGO_ID_AFTER_THE_MOVE = '3000000602';
const ORDER_ID_THAT_LEFT_THE_OPEN_ORDERS = '912345670000';

const STOP_LOSS_AT_SNAPSHOT = '48000';
const STOP_LOSS_AFTER_THE_MOVE = '46000';
const STOP_LOSS_ON_EXCHANGE_AT_ANOTHER_LEVEL = '47000';
const TAKE_PROFIT_AT_SNAPSHOT = '55000';
const TAKE_PROFIT_AFTER_THE_MOVE = '56000';

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

const createDeferred = (): Deferred => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const exchangeAlgoOrder = (overrides: Partial<FuturesAlgoOrder>): FuturesAlgoOrder => ({
  algoId: STOP_LOSS_ALGO_ID_AT_SNAPSHOT,
  clientAlgoId: 'client-algo-id',
  symbol: SYMBOL,
  side: 'SELL',
  positionSide: 'BOTH',
  type: 'STOP_MARKET',
  quantity: '0.01',
  triggerPrice: STOP_LOSS_AT_SNAPSHOT,
  algoStatus: 'NEW',
  reduceOnly: true,
  closePosition: false,
  createTime: Date.now(),
  updateTime: Date.now(),
  ...overrides,
});

const createProtectedPosition = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    stopLoss: STOP_LOSS_AT_SNAPSHOT,
    stopLossAlgoId: STOP_LOSS_ALGO_ID_AT_SNAPSHOT,
    takeProfit: TAKE_PROFIT_AT_SNAPSHOT,
    takeProfitAlgoId: TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT,
  });
  return { user, wallet, execution };
};

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const moveStopLossLikeTheRoute = async (executionId: string): Promise<void> => {
  await getTestDatabase()
    .update(tradeExecutions)
    .set({ stopLossAlgoId: STOP_LOSS_ALGO_ID_AFTER_THE_MOVE, stopLoss: STOP_LOSS_AFTER_THE_MOVE, updatedAt: new Date() })
    .where(eq(tradeExecutions.id, executionId));
};

const moveTakeProfitLikeTheRoute = async (executionId: string): Promise<void> => {
  await getTestDatabase()
    .update(tradeExecutions)
    .set({ takeProfitAlgoId: TAKE_PROFIT_ALGO_ID_AFTER_THE_MOVE, takeProfit: TAKE_PROFIT_AFTER_THE_MOVE, updatedAt: new Date() })
    .where(eq(tradeExecutions.id, executionId));
};

const syncOnlyWallet = async () => {
  const results = await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
  const [result] = results;
  if (!result || results.length !== 1) throw new Error(`Expected one synced wallet, got ${results.length}`);
  return result;
};

const syncWhileTheRouteWritesAfterTheSnapshot = async (
  position: { userId: string; walletId: string },
  routeWrite: () => Promise<void>,
) => {
  await createTestOrder({
    userId: position.userId,
    walletId: position.walletId,
    orderId: ORDER_ID_THAT_LEFT_THE_OPEN_ORDERS,
    symbol: SYMBOL,
    side: 'BUY',
    type: 'LIMIT',
    status: 'NEW',
  });
  const snapshotTaken = createDeferred();
  const routeHasWritten = createDeferred();
  mockGetOrder.mockImplementation(async () => {
    snapshotTaken.resolve();
    await routeHasWritten.promise;
    return { status: 'NEW' };
  });

  const syncing = syncOnlyWallet();
  await snapshotTaken.promise;
  await routeWrite();
  routeHasWritten.resolve();
  return syncing;
};

describe('order sync whose snapshot is older than the execution row', () => {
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
    mockGetOpenOrders.mockResolvedValue([]);
    mockGetPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: '0.01' }]);
  });

  describe('when the route writes a new protection id between the snapshot and the fix', () => {
    it('keeps the new take profit instead of clearing the one the snapshot no longer found', async () => {
      const { execution } = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([exchangeAlgoOrder({})]);

      const result = await syncWhileTheRouteWritesAfterTheSnapshot(execution, () => moveTakeProfitLikeTheRoute(execution.id));

      const row = await readExecution(execution.id);
      expect(row.takeProfitAlgoId).toBe(TAKE_PROFIT_ALGO_ID_AFTER_THE_MOVE);
      expect(parseFloat(row.takeProfit ?? '0')).toBe(parseFloat(TAKE_PROFIT_AFTER_THE_MOVE));
      expect(result.fixedOrders).toEqual([]);
      expect(result.mismatchedOrders).toEqual([]);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ executionId: execution.id, field: 'takeProfit', oldAlgoId: TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT }),
        FIX_SKIPPED_LOG,
      );
    });

    it('keeps the new stop loss instead of linking another stop order found on the symbol', async () => {
      const { execution } = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([
        exchangeAlgoOrder({ algoId: OTHER_STOP_ALGO_ID_ON_THE_SYMBOL, triggerPrice: STOP_LOSS_ON_EXCHANGE_AT_ANOTHER_LEVEL }),
        exchangeAlgoOrder({ algoId: TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT, type: 'TAKE_PROFIT_MARKET', triggerPrice: TAKE_PROFIT_AT_SNAPSHOT }),
      ]);

      const result = await syncWhileTheRouteWritesAfterTheSnapshot(execution, () => moveStopLossLikeTheRoute(execution.id));

      const row = await readExecution(execution.id);
      expect(row.stopLossAlgoId).toBe(STOP_LOSS_ALGO_ID_AFTER_THE_MOVE);
      expect(parseFloat(row.stopLoss ?? '0')).toBe(parseFloat(STOP_LOSS_AFTER_THE_MOVE));
      expect(result.fixedOrders).toEqual([]);
    });

    it('keeps the new stop loss instead of writing back the old order at the exchange price', async () => {
      const { execution } = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([
        exchangeAlgoOrder({ triggerPrice: STOP_LOSS_ON_EXCHANGE_AT_ANOTHER_LEVEL }),
        exchangeAlgoOrder({ algoId: TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT, type: 'TAKE_PROFIT_MARKET', triggerPrice: TAKE_PROFIT_AT_SNAPSHOT }),
      ]);

      const result = await syncWhileTheRouteWritesAfterTheSnapshot(execution, () => moveStopLossLikeTheRoute(execution.id));

      const row = await readExecution(execution.id);
      expect(row.stopLossAlgoId).toBe(STOP_LOSS_ALGO_ID_AFTER_THE_MOVE);
      expect(parseFloat(row.stopLoss ?? '0')).toBe(parseFloat(STOP_LOSS_AFTER_THE_MOVE));
      expect(result.fixedOrders).toEqual([]);
    });

    it('still fixes the take profit when the route only moved the stop loss', async () => {
      const { execution } = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([exchangeAlgoOrder({})]);

      const result = await syncWhileTheRouteWritesAfterTheSnapshot(execution, () => moveStopLossLikeTheRoute(execution.id));

      const row = await readExecution(execution.id);
      expect(row.stopLossAlgoId).toBe(STOP_LOSS_ALGO_ID_AFTER_THE_MOVE);
      expect(row.takeProfitAlgoId).toBeNull();
      expect(result.fixedOrders.map((fix) => fix.field)).toEqual(['takeProfit']);
    });
  });

  describe('when the row still holds what the snapshot saw', () => {
    it('links the stop order found on the symbol when the stored one is gone', async () => {
      const { execution } = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([
        exchangeAlgoOrder({ algoId: OTHER_STOP_ALGO_ID_ON_THE_SYMBOL, triggerPrice: STOP_LOSS_ON_EXCHANGE_AT_ANOTHER_LEVEL }),
        exchangeAlgoOrder({ algoId: TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT, type: 'TAKE_PROFIT_MARKET', triggerPrice: TAKE_PROFIT_AT_SNAPSHOT }),
      ]);

      const result = await syncOnlyWallet();

      const row = await readExecution(execution.id);
      expect(row.stopLossAlgoId).toBe(OTHER_STOP_ALGO_ID_ON_THE_SYMBOL);
      expect(parseFloat(row.stopLoss ?? '0')).toBe(parseFloat(STOP_LOSS_ON_EXCHANGE_AT_ANOTHER_LEVEL));
      expect(result.fixedOrders.map((fix) => fix.field)).toEqual(['stopLoss']);
    });

    it('clears the take profit that is gone from the exchange', async () => {
      const { execution } = await createProtectedPosition();
      mockGetOpenAlgoOrders.mockResolvedValue([exchangeAlgoOrder({})]);

      const result = await syncOnlyWallet();

      const row = await readExecution(execution.id);
      expect(row.takeProfitAlgoId).toBeNull();
      expect(row.takeProfit).toBeNull();
      expect(result.fixedOrders.map((fix) => fix.field)).toEqual(['takeProfit']);
    });
  });

  describe('the protection id helpers', () => {
    it('clear a field only while the row holds the algo id the caller last saw', async () => {
      const { execution } = await createProtectedPosition();

      const writtenWithAnOutdatedId = await clearProtectionOrderIds(execution.id, 'stopLoss', { stopLoss: STOP_LOSS_ALGO_ID_AFTER_THE_MOVE });
      const rowAfterTheRefusedWrite = await readExecution(execution.id);
      const writtenWithTheCurrentId = await clearProtectionOrderIds(execution.id, 'stopLoss', { stopLoss: STOP_LOSS_ALGO_ID_AT_SNAPSHOT });
      const rowAfterTheAcceptedWrite = await readExecution(execution.id);

      expect(writtenWithAnOutdatedId).toBe(false);
      expect(rowAfterTheRefusedWrite.stopLossAlgoId).toBe(STOP_LOSS_ALGO_ID_AT_SNAPSHOT);
      expect(rowAfterTheRefusedWrite.updatedAt.getTime()).toBe(execution.updatedAt.getTime());
      expect(writtenWithTheCurrentId).toBe(true);
      expect(rowAfterTheAcceptedWrite.stopLossAlgoId).toBeNull();
      expect(rowAfterTheAcceptedWrite.takeProfitAlgoId).toBe(TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT);
    });

    it('update a field only while the row holds the algo id the caller last saw', async () => {
      const { execution } = await createProtectedPosition();

      const writtenWithAnOutdatedId = await updateProtectionOrderId(
        execution.id,
        'takeProfit',
        OTHER_STOP_ALGO_ID_ON_THE_SYMBOL,
        parseFloat(TAKE_PROFIT_AFTER_THE_MOVE),
        { takeProfit: TAKE_PROFIT_ALGO_ID_AFTER_THE_MOVE },
      );
      const rowAfterTheRefusedWrite = await readExecution(execution.id);
      const writtenWithTheCurrentId = await updateProtectionOrderId(
        execution.id,
        'takeProfit',
        TAKE_PROFIT_ALGO_ID_AFTER_THE_MOVE,
        parseFloat(TAKE_PROFIT_AFTER_THE_MOVE),
        { takeProfit: TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT },
      );
      const rowAfterTheAcceptedWrite = await readExecution(execution.id);

      expect(writtenWithAnOutdatedId).toBe(false);
      expect(rowAfterTheRefusedWrite.takeProfitAlgoId).toBe(TAKE_PROFIT_ALGO_ID_AT_SNAPSHOT);
      expect(writtenWithTheCurrentId).toBe(true);
      expect(rowAfterTheAcceptedWrite.takeProfitAlgoId).toBe(TAKE_PROFIT_ALGO_ID_AFTER_THE_MOVE);
      expect(parseFloat(rowAfterTheAcceptedWrite.takeProfit ?? '0')).toBe(parseFloat(TAKE_PROFIT_AFTER_THE_MOVE));
    });

    it('write unconditionally when the caller names no algo id', async () => {
      const { execution } = await createProtectedPosition();
      await moveStopLossLikeTheRoute(execution.id);

      const cleared = await clearProtectionOrderIds(execution.id, 'both');

      const row = await readExecution(execution.id);
      expect(cleared).toBe(true);
      expect(row.stopLossAlgoId).toBeNull();
      expect(row.takeProfitAlgoId).toBeNull();
    });
  });
});
