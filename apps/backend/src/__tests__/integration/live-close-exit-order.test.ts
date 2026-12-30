import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions } from '../../db/schema';
import type { FuturesOrderUpdate, UserStreamContext } from '../../services/user-stream/types';
import { createFuturesOrderUpdateEvent } from '../helpers/binance-mock';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import {
  createAuthenticatedUser,
  createTestOrder,
  createTestTradeExecution,
  createTestWallet,
} from '../helpers/test-fixtures';

const exchangeClients = vi.hoisted(() => ({
  futures: {
    getPosition: async () => ({ positionAmt: '0.01', entryPrice: '50000' }),
    submitOrder: vi.fn(),
    cancelOrder: vi.fn(),
    cancelAlgoOrder: vi.fn(),
  },
  spot: {
    submitOrder: vi.fn(),
    cancelOrder: vi.fn(),
  },
}));

const symbolFilters = vi.hoisted(
  () => new Map([['BTCUSDT', { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
);

vi.mock('../../exchange', async () => {
  const actual = await vi.importActual<typeof import('../../exchange')>('../../exchange');
  return {
    ...actual,
    getFuturesClient: () => exchangeClients.futures,
    getSpotClient: () => exchangeClients.spot,
  };
});

vi.mock('../../services/min-notional-filter', async () => {
  const actual = await vi.importActual<typeof import('../../services/min-notional-filter')>(
    '../../services/min-notional-filter',
  );
  return {
    ...actual,
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => symbolFilters }),
  };
});

import { executeExit } from '../../services/position-monitor/exit-execution';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const FUTURES_EXIT_ORDER_ID = '4071234567';
const SPOT_EXIT_ORDER_ID = '9087654321';
const EXIT_ORDER_TIME = 1766780000000;

const filledFuturesExitOrder = {
  orderId: FUTURES_EXIT_ORDER_ID,
  symbol: 'BTCUSDT',
  status: 'FILLED',
  clientOrderId: 'close-1',
  price: '0',
  avgPrice: '50500',
  origQty: '0.01',
  executedQty: '0.01',
  cumQuote: '505',
  timeInForce: 'GTC',
  type: 'MARKET',
  reduceOnly: true,
  closePosition: false,
  side: 'SELL' as const,
  positionSide: 'BOTH' as const,
  stopPrice: '0',
  workingType: 'CONTRACT_PRICE',
  priceProtect: false,
  origType: 'MARKET',
  time: EXIT_ORDER_TIME,
  updateTime: EXIT_ORDER_TIME,
};

const filledSpotExitOrderWithoutTimestamps = {
  orderId: SPOT_EXIT_ORDER_ID,
  symbol: 'BTCUSDT',
  side: 'SELL' as const,
  type: 'MARKET',
  status: 'FILLED',
  price: '0.00000000',
  origQty: '0.01',
  executedQty: '0.01',
};

const createExchangeWallet = (userId: string, marketType: 'FUTURES' | 'SPOT' = 'FUTURES') =>
  createTestWallet({
    userId,
    walletType: marketType === 'SPOT' ? 'testnet' : 'live',
    marketType,
    apiKey: 'encrypted-api-key',
    apiSecret: 'encrypted-api-secret',
  });

const createUserStreamContext = (wallet: Awaited<ReturnType<typeof createTestWallet>>): UserStreamContext => ({
  connections: new Map(),
  getCachedWallet: async () => wallet,
  invalidateWalletCache: vi.fn(),
  withPyramidLock: async (_walletId, _symbol, fn) => fn(),
  mergeIntoExistingPosition: vi.fn(),
  syncPositionFromExchange: vi.fn(),
  scheduleDebouncedSlTpUpdate: vi.fn(),
  cancelPendingEntryOrders: vi.fn(),
  closeResidualPosition: vi.fn(),
  verifyAlgoFillProcessed: vi.fn(),
  recentAlgoEntrySymbols: new Map(),
});

describe('exit order row behind trade_executions.exit_order_id', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await cleanupTables();
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
  });

  it('closes a live futures execution from the manual close and stores its exit order', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const execution = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, quantity: '0.01' });
    exchangeClients.futures.submitOrder.mockResolvedValue(filledFuturesExitOrder);

    const result = await createAuthenticatedCaller(user, session).trading.closeTradeExecution({ id: execution.id });

    expect(result.exitOrderId).toBe(FUTURES_EXIT_ORDER_ID);

    const [closed] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(closed?.status).toBe('closed');
    expect(closed?.exitOrderId).toBe(FUTURES_EXIT_ORDER_ID);

    const exitOrderRows = await db.select().from(orders).where(eq(orders.orderId, FUTURES_EXIT_ORDER_ID));
    expect(exitOrderRows).toHaveLength(1);
    expect(exitOrderRows[0]).toMatchObject({
      userId: user.id,
      walletId: wallet.id,
      symbol: 'BTCUSDT',
      side: 'SELL',
      type: 'MARKET',
      status: 'FILLED',
      price: '50500',
      origQty: '0.01',
      executedQty: '0.01',
      time: EXIT_ORDER_TIME,
      updateTime: EXIT_ORDER_TIME,
      marketType: 'FUTURES',
      reduceOnly: true,
    });
  });

  it('closes a testnet spot execution from the manual close and stores its exit order', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id, 'SPOT');
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      quantity: '0.01',
      marketType: 'SPOT',
    });
    exchangeClients.spot.submitOrder.mockResolvedValue(filledSpotExitOrderWithoutTimestamps);
    const closeRequestedAt = Date.now();

    const result = await createAuthenticatedCaller(user, session).trading.closeTradeExecution({
      id: execution.id,
      exitPrice: '50500',
    });

    expect(result.exitOrderId).toBe(SPOT_EXIT_ORDER_ID);

    const [closed] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(closed?.status).toBe('closed');
    expect(closed?.exitOrderId).toBe(SPOT_EXIT_ORDER_ID);

    const exitOrderRows = await db.select().from(orders).where(eq(orders.orderId, SPOT_EXIT_ORDER_ID));
    expect(exitOrderRows).toHaveLength(1);
    expect(exitOrderRows[0]).toMatchObject({
      userId: user.id,
      walletId: wallet.id,
      symbol: 'BTCUSDT',
      side: 'SELL',
      type: 'MARKET',
      status: 'FILLED',
      price: '0.00000000',
      marketType: 'SPOT',
      reduceOnly: false,
    });
    expect(exitOrderRows[0]?.time).toBeGreaterThanOrEqual(closeRequestedAt);
    expect(exitOrderRows[0]?.updateTime).toBeGreaterThanOrEqual(closeRequestedAt);
  });

  it('closes a live futures execution from the software stop and stores its exit order', async () => {
    const db = getTestDatabase();
    const { user } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      quantity: '0.01',
      stopLoss: '49000',
    });
    exchangeClients.futures.submitOrder.mockResolvedValue(filledFuturesExitOrder);

    await executeExit(execution, 49000, 'STOP_LOSS');

    const [closed] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(closed?.status).toBe('closed');
    expect(closed?.exitReason).toBe('STOP_LOSS');
    expect(closed?.exitOrderId).toBe(FUTURES_EXIT_ORDER_ID);
    expect(Number(closed?.exitPrice)).toBe(Number(filledFuturesExitOrder.avgPrice));

    const exitOrderRows = await db.select().from(orders).where(eq(orders.orderId, FUTURES_EXIT_ORDER_ID));
    expect(exitOrderRows).toHaveLength(1);
    expect(exitOrderRows[0]).toMatchObject({
      userId: user.id,
      walletId: wallet.id,
      symbol: 'BTCUSDT',
      side: 'SELL',
      type: 'MARKET',
      status: 'FILLED',
      marketType: 'FUTURES',
      reduceOnly: true,
    });
  });
  it('sends no exit order for a trade on a live spot wallet', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', apiKey: 'key', apiSecret: 'secret' });
    const execution = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, quantity: '0.01', marketType: 'SPOT' });

    await executeExit(execution, 49000, 'STOP_LOSS');

    expect(exchangeClients.spot.submitOrder).not.toHaveBeenCalled();
    const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(stored?.status).toBe('open');
  });

  it('closes the execution when the exit order row was already stored by an order sync', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const execution = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, quantity: '0.01' });
    await createTestOrder({
      userId: user.id,
      walletId: wallet.id,
      orderId: FUTURES_EXIT_ORDER_ID,
      side: 'SELL',
      status: 'FILLED',
    });
    exchangeClients.futures.submitOrder.mockResolvedValue(filledFuturesExitOrder);

    await createAuthenticatedCaller(user, session).trading.closeTradeExecution({ id: execution.id });

    const [closed] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(closed?.status).toBe('closed');
    expect(closed?.exitOrderId).toBe(FUTURES_EXIT_ORDER_ID);

    const exitOrderRows = await db.select().from(orders).where(eq(orders.orderId, FUTURES_EXIT_ORDER_ID));
    expect(exitOrderRows).toHaveLength(1);
  });

  it('does not open a position when the fill event of a breakeven manual close arrives after the close', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      quantity: '0.01',
      entryPrice: '50000',
    });
    exchangeClients.futures.submitOrder.mockResolvedValue({ ...filledFuturesExitOrder, avgPrice: '50000' });
    await createAuthenticatedCaller(user, session).trading.closeTradeExecution({ id: execution.id });

    const breakevenExitFill = createFuturesOrderUpdateEvent({
      symbol: 'BTCUSDT',
      orderId: Number(FUTURES_EXIT_ORDER_ID),
      side: 'SELL',
      status: 'FILLED',
      execType: 'TRADE',
      avgPrice: '50000',
      lastFilledPrice: '50000',
      executedQty: '0.01',
      realizedProfit: '0',
    }) as FuturesOrderUpdate;
    await handleOrderUpdate(createUserStreamContext(wallet), wallet.id, breakevenExitFill);

    const walletExecutions = await db.select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    expect(walletExecutions).toHaveLength(1);
    expect(walletExecutions[0]?.id).toBe(execution.id);
    expect(walletExecutions[0]?.status).toBe('closed');
  });
});
