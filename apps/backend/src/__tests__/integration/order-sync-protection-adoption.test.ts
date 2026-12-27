import type { PositionSide } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';

const mockGetPositions = vi.fn();
const algoOrderBook = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({
    getAlgoOrder: async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus: 'CANCELED', updateTime: Date.now() }),
  })),
  getOpenAlgoOrders: () => algoOrderBook.client.getOpenAlgoOrders(),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
}));

vi.mock('../../services/binance-futures-orders', () => ({
  getOpenOrders: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../services/min-notional-filter', () => ({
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

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { OrderSyncService } from '../../services/order-sync';

const SYMBOL = 'BTCUSDT';
const ORDER_QUANTITY = '0.01';
const VANISHED_STOP_LOSS_ALGO_ID = '3000000400';
const VANISHED_TAKE_PROFIT_ALGO_ID = '3000000401';
const STORED_STOP_LOSS = '48000';
const STORED_TAKE_PROFIT = '55000';
const ORDER_TRIGGER_PRICE = '47000';

type OrderSide = 'BUY' | 'SELL';
type ProtectionType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';

interface OrderOnExchange {
  type: ProtectionType;
  side: OrderSide;
  reduceOnly?: boolean;
  closePosition?: boolean;
}

const placeOnExchange = ({ type, side, reduceOnly = false, closePosition = false }: OrderOnExchange) =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side, type, triggerPrice: ORDER_TRIGGER_PRICE, quantity: ORDER_QUANTITY, reduceOnly, closePosition });

const openPositionWhoseProtectionOrdersAreGone = async (side: PositionSide) => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  mockGetPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: side === 'LONG' ? ORDER_QUANTITY : `-${ORDER_QUANTITY}` }]);
  return createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side,
    stopLoss: STORED_STOP_LOSS,
    stopLossAlgoId: VANISHED_STOP_LOSS_ALGO_ID,
    takeProfit: STORED_TAKE_PROFIT,
    takeProfitAlgoId: VANISHED_TAKE_PROFIT_ALGO_ID,
  });
};

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const syncOnlyWallet = async () => {
  const results = await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
  const [result] = results;
  if (!result || results.length !== 1) throw new Error(`Expected one synced wallet, got ${results.length}`);
  return result;
};

const LINKED_ID_COLUMN = { STOP_MARKET: 'stopLossAlgoId', TAKE_PROFIT_MARKET: 'takeProfitAlgoId' } as const;

describe('order sync adopting an exchange order as the protection of an open position', () => {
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
  });

  it.each<{ positionSide: PositionSide; order: OrderOnExchange }>([
    { positionSide: 'LONG', order: { type: 'STOP_MARKET', side: 'SELL', reduceOnly: true } },
    { positionSide: 'LONG', order: { type: 'TAKE_PROFIT_MARKET', side: 'SELL', reduceOnly: true } },
    { positionSide: 'LONG', order: { type: 'STOP_MARKET', side: 'SELL', closePosition: true } },
    { positionSide: 'SHORT', order: { type: 'STOP_MARKET', side: 'BUY', reduceOnly: true } },
    { positionSide: 'SHORT', order: { type: 'TAKE_PROFIT_MARKET', side: 'BUY', closePosition: true } },
  ])('links a $order.type $order.side order that can only close a $positionSide position', async ({ positionSide, order }) => {
    const execution = await openPositionWhoseProtectionOrdersAreGone(positionSide);
    const orderOnExchange = placeOnExchange(order);

    const result = await syncOnlyWallet();

    expect((await readExecution(execution.id))[LINKED_ID_COLUMN[order.type]]).toBe(orderOnExchange.algoId);
    expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([orderOnExchange.algoId]);
  });

  it.each<{ positionSide: PositionSide; order: OrderOnExchange; reason: string }>([
    { positionSide: 'LONG', order: { type: 'STOP_MARKET', side: 'BUY', reduceOnly: true }, reason: 'on the opening side' },
    { positionSide: 'LONG', order: { type: 'TAKE_PROFIT_MARKET', side: 'BUY', reduceOnly: true }, reason: 'on the opening side' },
    { positionSide: 'SHORT', order: { type: 'STOP_MARKET', side: 'SELL', reduceOnly: true }, reason: 'on the opening side' },
    { positionSide: 'SHORT', order: { type: 'TAKE_PROFIT_MARKET', side: 'SELL', closePosition: true }, reason: 'on the opening side' },
    { positionSide: 'LONG', order: { type: 'STOP_MARKET', side: 'SELL' }, reason: 'able to open a position' },
    { positionSide: 'LONG', order: { type: 'TAKE_PROFIT_MARKET', side: 'SELL' }, reason: 'able to open a position' },
    { positionSide: 'SHORT', order: { type: 'STOP_MARKET', side: 'BUY' }, reason: 'able to open a position' },
  ])('does not link a $order.type $order.side order $reason to a $positionSide position', async ({ positionSide, order }) => {
    const execution = await openPositionWhoseProtectionOrdersAreGone(positionSide);
    const orderOnExchange = placeOnExchange(order);

    const result = await syncOnlyWallet();

    const row = await readExecution(execution.id);
    expect(row.stopLossAlgoId).toBeNull();
    expect(row.takeProfitAlgoId).toBeNull();
    expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([orderOnExchange.algoId]);
    expect(algoOrderBook.openAlgoOrders(order.type).map((open) => open.algoId)).toEqual([orderOnExchange.algoId]);
  });
});
