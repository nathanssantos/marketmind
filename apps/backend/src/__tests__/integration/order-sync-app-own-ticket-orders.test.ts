import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';

const mockGetPositions = vi.fn();
const algoOrderBook = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/binance/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({
    getAlgoOrder: async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus: 'CANCELED', updateTime: Date.now() }),
  })),
  getOpenAlgoOrders: () => algoOrderBook.client.getOpenAlgoOrders(),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
}));

vi.mock('../../services/binance/binance-futures-orders', () => ({
  getOpenOrders: vi.fn().mockResolvedValue([]),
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

import { OrderSyncService } from '../../services/order-sync/order-sync';

const SYMBOL = 'BTCUSDT';
const ORDER_QUANTITY = '0.01';
const TICKET_STOP_TRIGGER_PRICE = '47500';
const STOP_LOSS_PRICE = '48000';
const VANISHED_STOP_LOSS_ALGO_ID = '3000000400';

type TestWallet = Awaited<ReturnType<typeof createTestWallet>>;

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

const placeReduceOnlyStopOnExchange = (triggerPrice: string) =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice, quantity: ORDER_QUANTITY, reduceOnly: true });

const algoOrderIdsOnExchange = (): string[] => algoOrderBook.openAlgoOrders('STOP_MARKET').map((order) => order.algoId);

const placeTicketStop = async (wallet: TestWallet, row: { status?: string; type?: string } = {}) => {
  const ticketOrder = placeReduceOnlyStopOnExchange(TICKET_STOP_TRIGGER_PRICE);
  await createTestOrder({
    userId: wallet.userId,
    walletId: wallet.id,
    orderId: ticketOrder.algoId,
    symbol: SYMBOL,
    side: 'SELL',
    type: row.type ?? 'STOP_MARKET',
    price: TICKET_STOP_TRIGGER_PRICE,
    origQty: ORDER_QUANTITY,
    executedQty: '0',
    status: row.status ?? 'NEW',
  });
  return ticketOrder.algoId;
};

const openPositionWithLinkedStop = async (wallet: TestWallet) => {
  const stopOrder = placeReduceOnlyStopOnExchange(STOP_LOSS_PRICE);
  mockGetPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: ORDER_QUANTITY }]);
  return createTestTradeExecution({
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    stopLoss: STOP_LOSS_PRICE,
    stopLossAlgoId: stopOrder.algoId,
  });
};

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const syncWallet = async (walletId: string, options: { autoCancelOrphans: boolean }) => {
  const results = await new OrderSyncService().runOnce({ ...options, autoFixMismatches: true });
  const result = results.find((candidate) => candidate.walletId === walletId);
  if (!result) throw new Error(`Wallet ${walletId} was not synced`);
  return result;
};

describe('order sync of a wallet with a reduce-only conditional order placed from the ticket', () => {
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

  it('does not report the ticket order as an orphan while its symbol has a position', async () => {
    const wallet = await createLiveFuturesWallet();
    await openPositionWithLinkedStop(wallet);
    await placeTicketStop(wallet);

    const result = await syncWallet(wallet.id, { autoCancelOrphans: true });

    expect(result.orphanOrders).toEqual([]);
    expect(algoOrderIdsOnExchange()).toHaveLength(2);
  });

  it('reports the ticket order that outlived its position and takes it off the exchange when cancelling is on', async () => {
    const wallet = await createLiveFuturesWallet();
    const ticketAlgoId = await placeTicketStop(wallet);

    const result = await syncWallet(wallet.id, { autoCancelOrphans: true });

    expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([ticketAlgoId]);
    expect(result.cancelledOrphans).toBe(1);
    expect(algoOrderIdsOnExchange()).toEqual([]);
  });

  it('does not adopt the ticket order as the stop loss of the open position', async () => {
    const wallet = await createLiveFuturesWallet();
    const ticketAlgoId = await placeTicketStop(wallet);
    mockGetPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: ORDER_QUANTITY }]);
    const execution = await createTestTradeExecution({
      userId: wallet.userId,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      stopLoss: STOP_LOSS_PRICE,
      stopLossAlgoId: VANISHED_STOP_LOSS_ALGO_ID,
    });

    await syncWallet(wallet.id, { autoCancelOrphans: false });

    expect((await readExecution(execution.id)).stopLossAlgoId).toBeNull();
    expect(algoOrderIdsOnExchange()).toEqual([ticketAlgoId]);
  });

  it.each([
    { reason: 'its row is no longer NEW', row: { status: 'CANCELED' } },
    { reason: 'its row is not a conditional order', row: { type: 'LIMIT' } },
  ])('still reports an order next to a position when $reason', async ({ row }) => {
    const wallet = await createLiveFuturesWallet();
    await openPositionWithLinkedStop(wallet);
    const algoId = await placeTicketStop(wallet, row);

    const result = await syncWallet(wallet.id, { autoCancelOrphans: false });

    expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([algoId]);
  });

  it('still reports an order next to a position when its row belongs to another wallet', async () => {
    const wallet = await createLiveFuturesWallet();
    const otherWallet = await createLiveFuturesWallet();
    await openPositionWithLinkedStop(wallet);
    const algoId = await placeTicketStop(otherWallet);

    const result = await syncWallet(wallet.id, { autoCancelOrphans: false });

    expect(result.orphanOrders.map((orphan) => orphan.algoId)).toEqual([algoId]);
  });
});
