import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDatabase, teardownTestDatabase, cleanupTables, getTestDatabase } from '../helpers/test-db';
import { createTestWallet, createAuthenticatedUser } from '../helpers/test-fixtures';
import { tradeExecutions, wallets, orders } from '../../db/schema';
import { eq } from 'drizzle-orm';
import { generateEntityId } from '../../utils/id';
import {
  createFuturesOrderUpdateEvent,
  createFuturesAccountUpdateEvent,
  createFuturesMarginCallEvent,
  createFuturesConfigUpdateEvent,
  createFuturesAlgoUpdateEvent,
  createFuturesConditionalOrderRejectEvent,
} from '../helpers/binance-mock';

const { MockWebsocketClient, getMockWsClient, setMockWsClient: _setMockWsClient } = vi.hoisted(() => {
  let mockWsClient: MockWebSocketClient | undefined;

  interface MockWebSocketClient {
    on: ReturnType<typeof vi.fn>;
    subscribeUsdFuturesUserDataStream: ReturnType<typeof vi.fn>;
    closeAll: ReturnType<typeof vi.fn>;
    handlers: Record<string, ((data: unknown) => void)[]>;
    emit: (event: string, data: unknown) => void;
  }

  class MockWebsocketClient {
    handlers: Record<string, ((data: unknown) => void)[]> = {};
    on: ReturnType<typeof vi.fn>;
    subscribeUsdFuturesUserDataStream: ReturnType<typeof vi.fn>;
    closeAll: ReturnType<typeof vi.fn>;

    emit(event: string, data: unknown) {
      const eventHandlers = this.handlers[event] || [];
      eventHandlers.forEach(handler => handler(data));
    }

    constructor() {
      this.on = vi.fn((event: string, handler: (data: unknown) => void) => {
        if (!this.handlers[event]) this.handlers[event] = [];
        this.handlers[event].push(handler);
      });
      this.subscribeUsdFuturesUserDataStream = vi.fn().mockResolvedValue({ wsKey: 'usdmPrivate', ws: {} });
      this.closeAll = vi.fn();
      mockWsClient = this;
    }
  }

  return {
    MockWebsocketClient,
    getMockWsClient: () => mockWsClient,
    setMockWsClient: (client: MockWebSocketClient | undefined) => { mockWsClient = client; },
  };
});

vi.mock('binance', () => {
  return {
    WebsocketClient: MockWebsocketClient,
  };
});

const mockGetPosition = vi.fn().mockResolvedValue(null);
const mockCancelFuturesAlgoOrder = vi.fn().mockResolvedValue({ status: 'CANCELLED' });
const mockCancelAlgoOrderOnTheClient = vi.fn().mockResolvedValue({ code: '200', msg: 'success' });

vi.mock('../../services/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({
    cancelOrder: vi.fn().mockResolvedValue({ status: 'CANCELED' }),
    getOrder: vi.fn().mockResolvedValue({ status: 'CANCELED', origQty: '0.5', executedQty: '0', avgPrice: '0' }),
    cancelAlgoOrder: (...args: unknown[]) => mockCancelAlgoOrderOnTheClient(...args),
    getCurrentPositionMode: vi.fn().mockResolvedValue({ dualSidePosition: false }),
  })),
  isPaperWallet: vi.fn((wallet) => wallet.walletType === 'paper'),
  getWalletType: vi.fn((wallet) => wallet.walletType === 'testnet' ? 'testnet' : 'live'),
  cancelFuturesAlgoOrder: (...args: unknown[]) => mockCancelFuturesAlgoOrder(...args),
  cancelFuturesOrder: vi.fn().mockResolvedValue(undefined),
  getOpenOrders: vi.fn().mockResolvedValue([]),
  getOpenAlgoOrders: vi.fn().mockResolvedValue([]),
  getOrderEntryFee: vi.fn().mockResolvedValue(null),
  getLastClosingTrade: vi.fn().mockResolvedValue(null),
  getAllTradeFeesForPosition: vi.fn().mockResolvedValue(null),
  getPosition: (...args: unknown[]) => mockGetPosition(...args),
  closePosition: vi.fn().mockResolvedValue(undefined),
  cancelAllSymbolOrders: vi.fn().mockResolvedValue(undefined),
}));

const mockCancelAllProtectionOrders = vi.fn().mockResolvedValue(undefined);
const mockCancelAllOpenProtectionOrdersOnExchange = vi.fn().mockResolvedValue(undefined);
const mockCreateStopLossOrder = vi.fn().mockResolvedValue({ orderId: null, algoId: '999001', isAlgoOrder: true });
const mockCreateTakeProfitOrder = vi.fn().mockResolvedValue({ orderId: null, algoId: '999002', isAlgoOrder: true });
const mockUpdateStopLossOrder = vi.fn().mockResolvedValue({ orderId: null, algoId: '999003', isAlgoOrder: true });
const mockUpdateTakeProfitOrder = vi.fn().mockResolvedValue({ orderId: null, algoId: '999004', isAlgoOrder: true });

vi.mock('../../services/protection-orders', () => ({
  cancelAllProtectionOrders: (...args: unknown[]) => mockCancelAllProtectionOrders(...args),
  cancelAllOpenProtectionOrdersOnExchange: (...args: unknown[]) => mockCancelAllOpenProtectionOrdersOnExchange(...args),
  createStopLossOrder: (...args: unknown[]) => mockCreateStopLossOrder(...args),
  createTakeProfitOrder: (...args: unknown[]) => mockCreateTakeProfitOrder(...args),
  updateStopLossOrder: (...args: unknown[]) => mockUpdateStopLossOrder(...args),
  updateTakeProfitOrder: (...args: unknown[]) => mockUpdateTakeProfitOrder(...args),
}));

vi.mock('../../services/position-sync', () => ({
  positionSyncService: {
    syncWallet: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: {
    invalidateExecutionCache: vi.fn(),
  },
}));

vi.mock('../../services/encryption', () => ({
  decryptApiKey: vi.fn((encrypted) => `decrypted_${encrypted}`),
}));

const mockEmitRiskAlert = vi.fn();
const mockEmitWalletUpdate = vi.fn();
const mockEmitPositionUpdate = vi.fn();
const mockEmitOrderUpdate = vi.fn();
const mockEmitPositionClosed = vi.fn();

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitRiskAlert: mockEmitRiskAlert,
    emitWalletUpdate: mockEmitWalletUpdate,
    emitPositionUpdate: mockEmitPositionUpdate,
    emitOrderUpdate: mockEmitOrderUpdate,
    emitPositionClosed: mockEmitPositionClosed,
    emitTradeNotification: vi.fn(),
    emitOrderCancelled: vi.fn(),
  })),
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({
    emitPositionClosed: vi.fn(),
  })),
}));

vi.mock('../../services/user-stream/handle-order-update', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/handle-order-update')>();
  return { ...actual, handleOrderUpdate: vi.fn(actual.handleOrderUpdate) };
});

vi.mock('../../services/user-stream/handle-algo-update', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/handle-algo-update')>();
  return { ...actual, handleAlgoOrderUpdate: vi.fn(actual.handleAlgoOrderUpdate) };
});

vi.mock('../../services/user-stream/handle-account-events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/handle-account-events')>();
  return {
    ...actual,
    handleAccountUpdate: vi.fn(actual.handleAccountUpdate),
    handleMarginCall: vi.fn(actual.handleMarginCall),
    handleConditionalOrderReject: vi.fn(actual.handleConditionalOrderReject),
  };
});

vi.mock('../../services/user-stream/orders-after-close', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/orders-after-close')>();
  return { ...actual, cancelStoredProtectionOrders: vi.fn(actual.cancelStoredProtectionOrders) };
});

vi.mock('../../services/user-stream/debounced-sltp-update', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/debounced-sltp-update')>();
  return { ...actual, executeDebouncedSlTpUpdate: vi.fn(actual.executeDebouncedSlTpUpdate) };
});

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { cancelStoredProtectionOrders } from '../../services/user-stream/orders-after-close';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleAccountUpdate, handleConditionalOrderReject, handleMarginCall } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import { REFUSED_LEG_RECHECK_MS } from '../../services/user-stream/refused-order-notice';

interface StartedWorkSource {
  mock: { results: Array<{ value: unknown }> };
}

const streamWorkSources: StartedWorkSource[] = [
  vi.mocked(handleOrderUpdate),
  vi.mocked(handleAccountUpdate),
  vi.mocked(handleMarginCall),
  vi.mocked(handleConditionalOrderReject),
  vi.mocked(handleAlgoOrderUpdate),
  vi.mocked(executeDebouncedSlTpUpdate),
  vi.mocked(cancelStoredProtectionOrders),
  vi.spyOn(BinanceFuturesUserStreamService.prototype, 'cancelPendingEntryOrders'),
  vi.spyOn(BinanceFuturesUserStreamService.prototype, 'closeResidualPosition'),
  vi.spyOn(BinanceFuturesUserStreamService.prototype as unknown as { resizeProtection: () => Promise<unknown> }, 'resizeProtection'),
];

const startedStreamWork = (): unknown[] =>
  streamWorkSources.flatMap((source) => source.mock.results.map((result) => result.value));

const streamWorkSettled = async (): Promise<void> => {
  let settledCount = -1;
  let started = startedStreamWork();
  while (started.length !== settledCount) {
    settledCount = started.length;
    await Promise.allSettled(started);
    started = startedStreamWork();
  }
};

const deliver = async (event: unknown): Promise<void> => {
  getMockWsClient()?.emit('message', event);
  await streamWorkSettled();
};

describe('BinanceFuturesUserStreamService', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
  });

  describe('start and stop', () => {
    it('should start the service', async () => {
      const service = new BinanceFuturesUserStreamService();
      await service.start();
      expect((service as unknown as { isRunning: boolean }).isRunning).toBe(true);
      service.stop();
    });

    it('should not start twice', async () => {
      const service = new BinanceFuturesUserStreamService();
      await service.start();
      await service.start();
      expect((service as unknown as { isRunning: boolean }).isRunning).toBe(true);
      service.stop();
    });

    it('should stop the service and close all connections', async () => {
      const service = new BinanceFuturesUserStreamService();
      await service.start();
      service.stop();
      expect((service as unknown as { isRunning: boolean }).isRunning).toBe(false);
    });
  });

  describe('subscribeWallet', () => {
    it('should skip paper wallets', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      expect(service.isWalletSubscribed(wallet.id)).toBe(false);
      service.stop();
    });

    it('should subscribe live wallets', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      expect(service.isWalletSubscribed(wallet.id)).toBe(true);
      service.stop();
    });

    it('should not subscribe same wallet twice', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);
      await service.subscribeWallet(wallet);

      expect(service.isWalletSubscribed(wallet.id)).toBe(true);
      service.stop();
    });
  });

  describe('unsubscribeWallet', () => {
    it('should unsubscribe a wallet', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);
      expect(service.isWalletSubscribed(wallet.id)).toBe(true);

      service.unsubscribeWallet(wallet.id);
      expect(service.isWalletSubscribed(wallet.id)).toBe(false);
      service.stop();
    });
  });


  describe('handleOrderUpdate - stop loss filled', () => {
    it('should close position when stop loss is filled', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '123456789',
        takeProfitOrderId: '987654321',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesOrderUpdateEvent({
        symbol: 'BTCUSDT',
        orderId: 123456789,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '49000',
        executedQty: '0.1',
      });

      await deliver(event);

      const [execution] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(execution!.status).toBe('closed');
      expect(execution!.exitReason).toBe('STOP_LOSS');
      expect(parseFloat(execution!.exitPrice!)).toBe(49000);
      expect(mockEmitOrderUpdate).toHaveBeenCalled();

      service.stop();
    });
  });

  describe('handleOrderUpdate - take profit filled', () => {
    it('should close position when take profit is filled', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '123456789',
        takeProfitOrderId: '987654321',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesOrderUpdateEvent({
        symbol: 'BTCUSDT',
        orderId: 987654321,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '53000',
        executedQty: '0.1',
      });

      await deliver(event);

      const [execution] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(execution!.status).toBe('closed');
      expect(execution!.exitReason).toBe('TAKE_PROFIT');
      expect(parseFloat(execution!.exitPrice!)).toBe(53000);

      service.stop();
    });
  });

  describe('handleOrderUpdate - SHORT position', () => {
    it('should calculate PnL correctly for SHORT position', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'SHORT',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '123456789',
        takeProfitOrderId: '987654321',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesOrderUpdateEvent({
        symbol: 'BTCUSDT',
        orderId: 987654321,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '48000',
        executedQty: '0.1',
      });

      await deliver(event);

      const [execution] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(execution!.status).toBe('closed');
      expect(parseFloat(execution!.pnl!)).toBeGreaterThan(0);

      service.stop();
    });
  });

  describe('handleAccountUpdate', () => {
    it('should update wallet balance from account update', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesAccountUpdateEvent({
        reason: 'DEPOSIT',
        balances: [{ asset: 'USDT', walletBalance: '15000', crossWalletBalance: '15000', balanceChange: '5000' }],
      });

      await deliver(event);

      const [updatedWallet] = await db
        .select()
        .from(wallets)
        .where(eq(wallets.id, wallet.id));

      expect(parseFloat(updatedWallet!.currentBalance!)).toBe(15000);
      expect(mockEmitWalletUpdate).toHaveBeenCalled();

      service.stop();
    });

    it('should emit wallet update with position data from account update', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesAccountUpdateEvent({
        reason: 'ORDER',
        positions: [{
          symbol: 'BTCUSDT',
          positionAmount: '0.1',
          entryPrice: '51000',
          cumulativeRealized: '0',
          unrealizedPnL: '100',
          marginType: 'ISOLATED',
          isolatedWallet: '500',
          positionSide: 'BOTH',
        }],
      });

      await deliver(event);

      expect(mockEmitWalletUpdate).toHaveBeenCalledWith(
        wallet.id,
        expect.objectContaining({
          reason: 'ORDER',
          positions: expect.arrayContaining([
            expect.objectContaining({ s: 'BTCUSDT' }),
          ]),
        })
      );

      service.stop();
    });
  });

  describe('handleMarginCall', () => {
    it('should emit risk alert on margin call', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesMarginCallEvent({
        crossWalletBalance: '100',
        positions: [{
          symbol: 'BTCUSDT',
          positionSide: 'BOTH',
          positionAmount: '0.1',
          marginType: 'ISOLATED',
          isolatedWallet: '50',
          markPrice: '48000',
          unrealizedPnL: '-200',
          maintenanceMargin: '25',
        }],
      });

      await deliver(event);

      expect(mockEmitRiskAlert).toHaveBeenCalledWith(
        wallet.id,
        expect.objectContaining({
          type: 'LIQUIDATION_RISK',
          level: 'critical',
          symbol: 'BTCUSDT',
        })
      );

      service.stop();
    });
  });

  describe('handleConfigUpdate', () => {
    it('should handle leverage update silently', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesConfigUpdateEvent({
        symbol: 'BTCUSDT',
        leverage: 20,
      });

      expect(() => getMockWsClient()?.emit('message', event)).not.toThrow();

      service.stop();
    });

    it('should handle multi-asset mode update silently', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesConfigUpdateEvent({
        multiAssetMode: true,
      });

      expect(() => getMockWsClient()?.emit('message', event)).not.toThrow();

      service.stop();
    });
  });

  describe('error handling', () => {
    it('should handle invalid message gracefully', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      expect(() => getMockWsClient()?.emit('message', null)).not.toThrow();
      expect(() => getMockWsClient()?.emit('message', 'invalid')).not.toThrow();
      expect(() => getMockWsClient()?.emit('message', { e: 'UNKNOWN_EVENT' })).not.toThrow();

      service.stop();
    });

    it('ignores known non-essential events (TRADE_LITE, STRATEGY_UPDATE, GRID_UPDATE) without DB writes', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      await deliver({ e: 'TRADE_LITE', E: Date.now(), T: Date.now(), s: 'BTCUSDT', q: '0.1', p: '50000', m: false, c: 'x', S: 'BUY', L: '50000', l: '0.1', t: 1, i: 1 });
      await deliver({ e: 'STRATEGY_UPDATE', E: Date.now(), T: Date.now(), su: {} });
      await deliver({ e: 'GRID_UPDATE', E: Date.now(), T: Date.now(), gu: {} });

      expect(startedStreamWork()).toEqual([]);

      const [updated] = await db.select().from(wallets).where(eq(wallets.id, wallet.id));
      expect(parseFloat(updated!.currentBalance ?? '0')).toBe(10000);

      service.stop();
    });
  });

  describe('handleAccountUpdate transfers', () => {
    it('routes transfer reasons through applyTransferDelta and bumps totalDeposits', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      await deliver(createFuturesAccountUpdateEvent({
        reason: 'DEPOSIT',
        balances: [{ asset: 'USDT', walletBalance: '12000', crossWalletBalance: '12000', balanceChange: '2000' }],
      }));

      const [updated] = await db.select().from(wallets).where(eq(wallets.id, wallet.id));
      expect(parseFloat(updated!.currentBalance ?? '0')).toBe(12000);
      expect(parseFloat(updated!.totalDeposits ?? '0')).toBe(2000);

      service.stop();
    });

    it('ORDER reason does not bump totalDeposits (existing behavior preserved)', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      await deliver(createFuturesAccountUpdateEvent({
        reason: 'ORDER',
        balances: [{ asset: 'USDT', walletBalance: '10050', crossWalletBalance: '10050', balanceChange: '50' }],
      }));

      const [updated] = await db.select().from(wallets).where(eq(wallets.id, wallet.id));
      expect(parseFloat(updated!.currentBalance ?? '0')).toBe(10050);
      expect(parseFloat(updated!.totalDeposits ?? '0')).toBe(0);

      service.stop();
    });
  });

  describe('handleAlgoOrderUpdate - OCO-like behavior', () => {
    it('should set exitReason when algo SL is triggered', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossAlgoId: '111111',
        takeProfitAlgoId: '222222',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesAlgoUpdateEvent({
        symbol: 'BTCUSDT',
        algoId: 111111,
        status: 'TRIGGERED',
        orderType: 'STOP_MARKET',
        side: 'SELL',
      });

      await deliver(event);

      const [execution] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(execution!.exitReason).toBe('STOP_LOSS');
      expect(execution!.status).toBe('open');

      service.stop();
    });

    it('should set exitReason when algo TP is triggered', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossAlgoId: '111111',
        takeProfitAlgoId: '222222',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesAlgoUpdateEvent({
        symbol: 'BTCUSDT',
        algoId: 222222,
        status: 'TRIGGERED',
        orderType: 'TAKE_PROFIT_MARKET',
        side: 'SELL',
      });

      await deliver(event);

      const [execution] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(execution!.exitReason).toBe('TAKE_PROFIT');
      expect(execution!.status).toBe('open');

      service.stop();
    });

    it('should ignore CANCELLED algo orders (manual cancel)', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossAlgoId: '111111',
        takeProfitAlgoId: '222222',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesAlgoUpdateEvent({
        symbol: 'BTCUSDT',
        algoId: 111111,
        status: 'CANCELLED',
        orderType: 'STOP_MARKET',
      });

      await deliver(event);

      const [execution] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(execution!.exitReason).toBeNull();
      expect(execution!.status).toBe('open');

      service.stop();
    });
  });

  describe('handleConditionalOrderReject', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('should clear the order id and the price of a rejected order at the recheck', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLoss: '49000',
        stopLossAlgoId: '111111',
        takeProfitAlgoId: '222222',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesConditionalOrderRejectEvent({
        symbol: 'BTCUSDT',
        orderId: 111111,
        reason: 'PRICE_NOT_MET',
      });

      const readExecution = async () => (await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)))[0];

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldClearNativeTimers: true });
      await deliver(event);
      expect((await readExecution())?.stopLossAlgoId).toBe('111111');

      vi.advanceTimersByTime(REFUSED_LEG_RECHECK_MS);
      await vi.waitFor(async () =>
        expect(await readExecution()).toMatchObject({ status: 'open', stopLoss: null, stopLossAlgoId: null, takeProfitAlgoId: '222222' }));

      service.stop();
    });
  });

  describe('order ID clearing on position close', () => {
    it('should clear all order IDs when position closes', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '111111',
        stopLossAlgoId: '333333',
        takeProfitOrderId: '222222',
        takeProfitAlgoId: '444444',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesOrderUpdateEvent({
        symbol: 'BTCUSDT',
        orderId: 111111,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '49000',
        executedQty: '0.1',
      });

      await deliver(event);

      const [execution] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(execution!.status).toBe('closed');
      expect(execution!.stopLossOrderId).toBeNull();
      expect(execution!.stopLossAlgoId).toBeNull();
      expect(execution!.takeProfitOrderId).toBeNull();
      expect(execution!.takeProfitAlgoId).toBeNull();

      service.stop();
    });
  });

  describe('cancelPendingEntryOrders', () => {
    it('should cancel pending LIMIT entry orders via regular cancelOrder', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const openExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: openExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'ETHUSDT',
        side: 'LONG',
        entryPrice: '3000',
        quantity: '1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '500001',
        leverage: 10,
        openedAt: new Date(),
      });

      const limitEntryOrderId = '600001';
      await db.insert(orders).values({
        orderId: limitEntryOrderId,
        symbol: 'ETHUSDT',
        side: 'BUY',
        type: 'LIMIT',
        status: 'NEW',
        userId: user.id,
        walletId: wallet.id,
      });

      const pendingExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: pendingExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'ETHUSDT',
        side: 'LONG',
        entryPrice: '2900',
        quantity: '0.5',
        status: 'pending',
        marketType: 'FUTURES',
        entryOrderId: limitEntryOrderId,
        entryOrderType: 'LIMIT',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesOrderUpdateEvent({
        symbol: 'ETHUSDT',
        orderId: 500001,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '2800',
        executedQty: '1',
      });

      await deliver(event);

      const [pendingExec] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, pendingExecutionId));

      expect(pendingExec!.status).toBe('cancelled');
      expect(mockCancelFuturesAlgoOrder).not.toHaveBeenCalledWith(
        expect.anything(),
        limitEntryOrderId
      );

      service.stop();
    });

    it('should cancel pending STOP_MARKET entry orders with an algo order cancel', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const openExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: openExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'SOLUSDT',
        side: 'SHORT',
        entryPrice: '150',
        quantity: '10',
        status: 'open',
        marketType: 'FUTURES',
        takeProfitOrderId: '700001',
        leverage: 5,
        openedAt: new Date(),
      });

      const algoEntryOrderId = '800001';
      await db.insert(orders).values({
        orderId: algoEntryOrderId,
        symbol: 'SOLUSDT',
        side: 'SELL',
        type: 'STOP_MARKET',
        status: 'NEW',
        userId: user.id,
        walletId: wallet.id,
      });

      const pendingExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: pendingExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'SOLUSDT',
        side: 'SHORT',
        entryPrice: '155',
        quantity: '5',
        status: 'pending',
        marketType: 'FUTURES',
        entryOrderId: algoEntryOrderId,
        entryOrderType: 'STOP_MARKET',
        leverage: 5,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      mockCancelAlgoOrderOnTheClient.mockClear();

      const event = createFuturesOrderUpdateEvent({
        symbol: 'SOLUSDT',
        orderId: 700001,
        status: 'FILLED',
        execType: 'TRADE',
        side: 'BUY',
        avgPrice: '140',
        executedQty: '10',
      });

      await deliver(event);

      const [pendingExec] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, pendingExecutionId));

      expect(pendingExec!.status).toBe('cancelled');
      expect(mockCancelAlgoOrderOnTheClient).toHaveBeenCalledWith({ algoId: Number(algoEntryOrderId) });

      service.stop();
    });

    it('should cancel protection orders for each pending entry', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const openExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: openExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '900001',
        leverage: 10,
        openedAt: new Date(),
      });

      const pendingExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: pendingExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '48000',
        quantity: '0.05',
        status: 'pending',
        marketType: 'FUTURES',
        stopLossAlgoId: '910001',
        takeProfitAlgoId: '910002',
        leverage: 10,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      mockCancelAllProtectionOrders.mockClear();

      const event = createFuturesOrderUpdateEvent({
        symbol: 'BTCUSDT',
        orderId: 900001,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '48500',
        executedQty: '0.1',
      });

      await deliver(event);

      expect(mockCancelAllProtectionOrders).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'BTCUSDT',
          marketType: 'FUTURES',
          stopLossAlgoId: '910001',
          takeProfitAlgoId: '910002',
        })
      );

      service.stop();
    });

    it('should handle cancel failures gracefully without throwing', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const openExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: openExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '950001',
        leverage: 10,
        openedAt: new Date(),
      });

      const failingEntryOrderId = '960001';
      await db.insert(orders).values({
        orderId: failingEntryOrderId,
        symbol: 'BTCUSDT',
        side: 'BUY',
        type: 'LIMIT',
        status: 'NEW',
        userId: user.id,
        walletId: wallet.id,
      });

      const pendingExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: pendingExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '49000',
        quantity: '0.05',
        status: 'pending',
        marketType: 'FUTURES',
        entryOrderId: failingEntryOrderId,
        entryOrderType: 'LIMIT',
        leverage: 10,
        openedAt: new Date(),
      });

      mockCancelFuturesAlgoOrder.mockRejectedValueOnce(new Error('Network timeout'));
      mockCancelAllProtectionOrders.mockRejectedValueOnce(new Error('Exchange unavailable'));

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesOrderUpdateEvent({
        symbol: 'BTCUSDT',
        orderId: 950001,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '48000',
        executedQty: '0.1',
      });

      await deliver(event);

      const [pendingExec] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, pendingExecutionId));

      expect(pendingExec!.status).toBe('cancelled');

      service.stop();
    });

    it('should mark all pending entries as cancelled in DB', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const openExecutionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: openExecutionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: '0.1',
        status: 'open',
        marketType: 'FUTURES',
        stopLossOrderId: '970001',
        leverage: 10,
        openedAt: new Date(),
      });

      const pendingIds = [generateEntityId(), generateEntityId()];

      for (let i = 0; i < pendingIds.length; i++) {
        await db.insert(tradeExecutions).values({
          id: pendingIds[i]!,
          userId: user.id,
          walletId: wallet.id,
          symbol: 'BTCUSDT',
          side: 'LONG',
          entryPrice: (49000 - i * 1000).toString(),
          quantity: '0.05',
          status: 'pending',
          marketType: 'FUTURES',
          leverage: 10,
          openedAt: new Date(),
        });
      }

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      const event = createFuturesOrderUpdateEvent({
        symbol: 'BTCUSDT',
        orderId: 970001,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '48000',
        executedQty: '0.1',
      });

      await deliver(event);

      for (const pendingId of pendingIds) {
        const [exec] = await db
          .select()
          .from(tradeExecutions)
          .where(eq(tradeExecutions.id, pendingId!));
        expect(exec!.status).toBe('cancelled');
      }

      service.stop();
    });
  });

  describe('partial close SL/TP update', () => {
    const SLTP_DEBOUNCE_DELAY_MS = 3500;

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should trigger scheduleDebouncedSlTpUpdate when partial close happens with existing SL/TP', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const executionId = generateEntityId();
      const originalQty = '0.1';
      const remainingQty = '0.06';
      const slPrice = '48000';
      const tpPrice = '55000';

      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'XRPUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity: originalQty,
        status: 'open',
        marketType: 'FUTURES',
        stopLoss: slPrice,
        takeProfit: tpPrice,
        stopLossOrderId: '555001',
        takeProfitOrderId: '555002',
        leverage: 10,
        openedAt: new Date(),
      });

      mockGetPosition.mockReset();
      mockGetPosition.mockResolvedValue({
        symbol: 'XRPUSDT',
        positionAmt: remainingQty,
        entryPrice: '50000',
        markPrice: '51000',
        unRealizedProfit: '60',
        liquidationPrice: '45000',
        leverage: '10',
        marginType: 'ISOLATED',
        isolatedWallet: '500',
        notional: '3060',
        positionSide: 'BOTH',
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      mockCancelAllOpenProtectionOrdersOnExchange.mockClear();
      mockUpdateStopLossOrder.mockClear();
      mockUpdateTakeProfitOrder.mockClear();

      const event = createFuturesOrderUpdateEvent({
        symbol: 'XRPUSDT',
        orderId: 555001,
        status: 'FILLED',
        execType: 'TRADE',
        avgPrice: '49000',
        executedQty: '0.04',
      });

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldClearNativeTimers: true });
      await deliver(event);

      const [updatedExec] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      expect(updatedExec!.status).toBe('open');
      expect(parseFloat(updatedExec!.quantity)).toBe(parseFloat(remainingQty));
      expect(mockUpdateStopLossOrder).not.toHaveBeenCalled();
      expect(mockUpdateTakeProfitOrder).not.toHaveBeenCalled();

      vi.advanceTimersByTime(SLTP_DEBOUNCE_DELAY_MS);
      await streamWorkSettled();

      expect(mockCancelAllOpenProtectionOrdersOnExchange).not.toHaveBeenCalled();
      expect(mockUpdateStopLossOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'XRPUSDT',
          quantity: parseFloat(remainingQty),
          triggerPrice: parseFloat(slPrice),
          currentOrderId: '555001',
        })
      );
      expect(mockUpdateTakeProfitOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'XRPUSDT',
          quantity: parseFloat(remainingQty),
          triggerPrice: parseFloat(tpPrice),
          currentOrderId: '555002',
        })
      );

      mockGetPosition.mockReset();
      mockGetPosition.mockResolvedValue(null);

      service.stop();
    });
  });

  describe('protection resize scheduling', () => {
    const openProtectedPosition = async (quantity: string) => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });
      const executionId = generateEntityId();
      await getTestDatabase().insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        quantity,
        stopLoss: '48000',
        status: 'open',
        marketType: 'FUTURES',
        leverage: 1,
        openedAt: new Date(),
      });
      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);
      const scheduled = vi.spyOn(service, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => undefined);
      return { wallet, executionId, service, scheduled };
    };

    const exchangePositionOf = (quantity: string) => ({
      symbol: 'BTCUSDT',
      positionAmt: quantity,
      entryPrice: '50000',
      liquidationPrice: '45000',
      markPrice: '50000',
      unrealizedProfit: '0',
      leverage: 1,
      positionSide: 'BOTH',
    });

    it('schedules the resize as a size increase when an add is merged into the position', async () => {
      const { wallet, executionId, service, scheduled } = await openProtectedPosition('0.1');
      mockGetPosition.mockResolvedValueOnce(exchangePositionOf('0.15'));

      await service.mergeIntoExistingPosition(wallet.id, 'BTCUSDT', executionId, 0.05, 50100);

      expect(scheduled).toHaveBeenCalledTimes(1);
      expect(scheduled).toHaveBeenCalledWith(executionId, wallet.id, 'BTCUSDT', { sizeIncreased: true });

      mockGetPosition.mockReset();
      mockGetPosition.mockResolvedValue(null);
      service.stop();
    });

    it.each([
      ['a size increase', '0.15', true],
      ['not a size increase', '0.06', false],
    ])('schedules the resize as %s when the exchange sync finds the position at %s', async (_kind, exchangeQuantity, sizeIncreased) => {
      const { wallet, executionId, service, scheduled } = await openProtectedPosition('0.1');
      mockGetPosition.mockResolvedValueOnce(exchangePositionOf(exchangeQuantity));

      await service.syncPositionFromExchange(wallet.id, 'BTCUSDT', executionId, 'resize scheduling test');

      expect(scheduled).toHaveBeenCalledTimes(1);
      expect(scheduled).toHaveBeenCalledWith(executionId, wallet.id, 'BTCUSDT', { sizeIncreased });

      mockGetPosition.mockReset();
      mockGetPosition.mockResolvedValue(null);
      service.stop();
    });
  });

  describe('mergeIntoExistingPosition — pyramid double-count race', () => {
    // Regression: 2026-05-14 04:26 BTCUSDT. The three WS events of a
    // pyramid fill (TRADE_LITE + ACCOUNT_UPDATE + ORDER_TRADE_UPDATE)
    // arrive in the same WS frame and dispatch in parallel via `void`.
    // If `handle-account-events` syncPositionsFromAccountUpdate wins
    // the race, it writes `quantity = exchangeAbsQty` (the POST-fill
    // size) to the DB before `mergeIntoExistingPosition` runs. The old
    // additive math (`existingQty + addedQty`) then double-counts the
    // fill — concretely observed: position 0.221 → exchange reports
    // 0.331 → DB now 0.331; merge adds 0.110 → DB ends at 0.441.
    // Symptom: the debounced SL/TP update placed a SL sized for the
    // bogus 0.441 (algoId 4000001309952396 q="0.441") while the real
    // exchange position was 0.331. Next ACCOUNT_UPDATE / position-sync
    // corrected the DB but the over-sized SL stayed live until the
    // next debounced refresh.
    it('uses exchange positionAmt/entryPrice over additive math (race-safe)', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const executionId = generateEntityId();
      // Seed the DB in the racy state: handle-account-events already
      // wrote the post-fill size (0.331) before mergeIntoExistingPosition
      // got a chance to run.
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'SHORT',
        entryPrice: '79305.30966767',
        quantity: '0.331',
        status: 'open',
        marketType: 'FUTURES',
        leverage: 1,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      mockGetPosition.mockResolvedValueOnce({
        symbol: 'BTCUSDT',
        positionAmt: '-0.331',
        entryPrice: '79305.30966767',
        liquidationPrice: '85000',
        markPrice: '79300',
        unrealizedProfit: '0',
        leverage: 1,
        positionSide: 'BOTH',
      });

      await service.mergeIntoExistingPosition(
        wallet.id,
        'BTCUSDT',
        executionId,
        0.110,
        79298.9,
        undefined,
        'pyramid race test',
      );

      const [updated] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      // Must be 0.331 (exchange authority) — NOT 0.441 (additive).
      expect(parseFloat(updated!.quantity)).toBe(0.331);
      expect(parseFloat(updated!.entryPrice)).toBeCloseTo(79305.30966767, 5);

      mockGetPosition.mockReset();
      mockGetPosition.mockResolvedValue(null);
      service.stop();
    });

    it('falls back to additive math when exchange getPosition fails', async () => {
      const { user } = await createAuthenticatedUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        apiKey: 'test-api-key',
        apiSecret: 'test-api-secret',
        initialBalance: '10000',
      });

      const executionId = generateEntityId();
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: user.id,
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'SHORT',
        entryPrice: '79308.5',
        quantity: '0.221',
        status: 'open',
        marketType: 'FUTURES',
        leverage: 1,
        openedAt: new Date(),
      });

      const service = new BinanceFuturesUserStreamService();
      await service.subscribeWallet(wallet);

      mockGetPosition.mockRejectedValueOnce(new Error('exchange unavailable'));

      await service.mergeIntoExistingPosition(
        wallet.id,
        'BTCUSDT',
        executionId,
        0.110,
        79298.9,
        undefined,
        'pyramid fallback test',
      );

      const [updated] = await db
        .select()
        .from(tradeExecutions)
        .where(eq(tradeExecutions.id, executionId));

      // Fallback: 0.221 + 0.110 = 0.331 (additive — exchange unavailable).
      expect(parseFloat(updated!.quantity)).toBe(0.331);
      // Fallback entry price is the weighted average.
      expect(parseFloat(updated!.entryPrice)).toBeCloseTo(
        ((0.221 * 79308.5) + (0.110 * 79298.9)) / 0.331,
        4,
      );

      mockGetPosition.mockReset();
      mockGetPosition.mockResolvedValue(null);
      service.stop();
    });
  });
});
