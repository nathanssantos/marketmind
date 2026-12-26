import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { createFuturesOrderUpdateEvent } from '../helpers/binance-mock';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const mockEmitTradeNotification = vi.fn();
const mockBatchFetch = vi.fn();
const mockCreateStopLossOrder = vi.fn();
const mockCreateTakeProfitOrder = vi.fn();

vi.mock('../../services/price-cache', () => ({
  priceCache: {
    getPrice: vi.fn().mockReturnValue(null),
    updateFromWebSocket: vi.fn(),
    batchFetch: (...args: unknown[]) => mockBatchFetch(...args),
  },
}));

vi.mock('../../services/watcher-batch-logger', () => ({
  outputPendingOrdersCheckResults: vi.fn(),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitTradeNotification: mockEmitTradeNotification,
  })),
}));

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

vi.mock('../../services/protection-orders', () => ({
  createStopLossOrder: (...args: unknown[]) => mockCreateStopLossOrder(...args),
  createTakeProfitOrder: (...args: unknown[]) => mockCreateTakeProfitOrder(...args),
  cancelProtectionOrder: vi.fn(),
  cancelAllProtectionOrders: vi.fn(),
}));

vi.mock('../../services/binance-futures-client', () => ({
  getOrderEntryFee: vi.fn().mockResolvedValue(null),
  getPosition: vi.fn().mockResolvedValue(null),
  getConfiguredLeverage: vi.fn(),
  cancelFuturesAlgoOrder: vi.fn(),
}));

vi.mock('../../services/binance-client', () => ({
  createBinanceClientForPrices: vi.fn(),
  createBinanceFuturesClientForPrices: vi.fn(),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
  silentWsLogger: {},
}));

vi.mock('../../services/binance-futures-data', () => ({
  getBinanceFuturesDataService: vi.fn(),
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

vi.mock('../../services/trading/entry-protection', () => ({
  placeEntryProtection: vi.fn().mockResolvedValue({ errors: [] }),
}));

import { checkPendingOrders } from '../../services/position-monitor/pending-orders';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesOrderUpdate, UserStreamContext } from '../../services/user-stream/types';

const ENTRY_ORDER_ID = 555001;
const LIMIT_PRICE = '48000';
const PRICE_BELOW_LIMIT = 47500;
const ATTACHED_STOP_LOSS = '47000';
const ENTRY_QUANTITY = '0.1';
const PLACED_STOP_LOSS_ALGO_ID = '999001';

type ExchangeBackedWalletType = 'live' | 'testnet';

const createPendingLimitEntry = async (walletType: ExchangeBackedWalletType | 'paper', entryOrderId: string | null) => {
  const db = getTestDatabase();
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType,
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  if (entryOrderId) {
    await createTestOrder({
      userId: user.id,
      walletId: wallet.id,
      orderId: entryOrderId,
      side: 'BUY',
      type: 'LIMIT',
      price: LIMIT_PRICE,
      origQty: ENTRY_QUANTITY,
      executedQty: '0',
      status: 'NEW',
    });
  }
  const executionId = generateEntityId();
  await db.insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryOrderId,
    entryPrice: LIMIT_PRICE,
    limitEntryPrice: LIMIT_PRICE,
    quantity: ENTRY_QUANTITY,
    stopLoss: ATTACHED_STOP_LOSS,
    status: 'pending',
    openedAt: new Date(),
    entryOrderType: 'LIMIT',
    marketType: 'FUTURES',
    leverage: 10,
  });
  return { wallet, executionId };
};

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const createUserStreamContext = (wallet: Awaited<ReturnType<typeof createTestWallet>>): UserStreamContext => ({
  connections: new Map(),
  getCachedWallet: vi.fn().mockResolvedValue(wallet),
  invalidateWalletCache: vi.fn(),
  withPyramidLock: async (_walletId, _symbol, fn) => fn(),
  mergeIntoExistingPosition: vi.fn().mockResolvedValue(undefined),
  syncPositionFromExchange: vi.fn().mockResolvedValue(false),
  scheduleDebouncedSlTpUpdate: vi.fn(),
  cancelPendingEntryOrders: vi.fn().mockResolvedValue(undefined),
  closeResidualPosition: vi.fn().mockResolvedValue(undefined),
  verifyAlgoFillProcessed: vi.fn().mockResolvedValue(undefined),
  recentAlgoEntrySymbols: new Map(),
});

describe('pending LIMIT entry of an exchange-backed wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    mockBatchFetch.mockResolvedValue(new Map([['BTCUSDT-FUTURES', PRICE_BELOW_LIMIT]]));
    mockCreateStopLossOrder.mockResolvedValue({ orderId: null, algoId: PLACED_STOP_LOSS_ALGO_ID, isAlgoOrder: true });
    mockCreateTakeProfitOrder.mockResolvedValue({ orderId: null, algoId: null, isAlgoOrder: true });
  });

  it.each<ExchangeBackedWalletType>(['live', 'testnet'])(
    'stays pending on a %s wallet when the observed price reaches the limit before the exchange reports a fill',
    async (walletType) => {
      const { executionId } = await createPendingLimitEntry(walletType, String(ENTRY_ORDER_ID));

      await checkPendingOrders();

      const execution = await readExecution(executionId);
      expect(execution.status).toBe('pending');
      expect(parseFloat(execution.entryPrice)).toBe(parseFloat(LIMIT_PRICE));
      expect(mockEmitTradeNotification).not.toHaveBeenCalled();
    },
  );

  it('opens with its attached stop loss placed when the exchange fill arrives after the price already reached the limit', async () => {
    const { wallet, executionId } = await createPendingLimitEntry('live', String(ENTRY_ORDER_ID));

    await checkPendingOrders();

    const fillEvent = createFuturesOrderUpdateEvent({
      symbol: 'BTCUSDT',
      orderId: ENTRY_ORDER_ID,
      status: 'FILLED',
      execType: 'TRADE',
      side: 'BUY',
      avgPrice: LIMIT_PRICE,
      lastFilledPrice: LIMIT_PRICE,
      executedQty: ENTRY_QUANTITY,
    }) as unknown as FuturesOrderUpdate;

    await handleOrderUpdate(createUserStreamContext(wallet), wallet.id, fillEvent);

    expect(mockCreateStopLossOrder).toHaveBeenCalledTimes(1);
    expect(mockCreateStopLossOrder).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'BTCUSDT',
      side: 'LONG',
      quantity: parseFloat(ENTRY_QUANTITY),
      triggerPrice: parseFloat(ATTACHED_STOP_LOSS),
      marketType: 'FUTURES',
    }));

    const execution = await readExecution(executionId);
    expect(execution.status).toBe('open');
    expect(parseFloat(execution.entryPrice)).toBe(parseFloat(LIMIT_PRICE));
    expect(execution.stopLossAlgoId).toBe(PLACED_STOP_LOSS_ALGO_ID);
  });

  it('still opens a paper wallet entry that has no exchange order when the observed price reaches the limit', async () => {
    const { executionId } = await createPendingLimitEntry('paper', null);

    await checkPendingOrders();

    const execution = await readExecution(executionId);
    expect(execution.status).toBe('open');
    expect(parseFloat(execution.entryPrice)).toBe(PRICE_BELOW_LIMIT);
  });
});
