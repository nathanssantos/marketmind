import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import {
  createAuthenticatedUser,
  createTestAutoTradingConfig,
  createTestOrder,
  createTestTradeExecution,
  createTestWallet,
} from '../helpers/test-fixtures';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrder } from '../../exchange/futures-client';
import { generateEntityId } from '../../utils/id';

const mockGetOpenAlgoOrders = vi.fn();
const mockGetPositions = vi.fn();
const mockGetOpenOrders = vi.fn();
const mockGetAccountInfo = vi.fn();
const mockCancelFuturesAlgoOrder = vi.fn();

vi.mock('../../services/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({})),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
  getOpenAlgoOrders: (...args: unknown[]) => mockGetOpenAlgoOrders(...args),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  getOpenOrders: (...args: unknown[]) => mockGetOpenOrders(...args),
  getAccountInfo: (...args: unknown[]) => mockGetAccountInfo(...args),
  cancelFuturesAlgoOrder: (...args: unknown[]) => mockCancelFuturesAlgoOrder(...args),
}));

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { runStartupAudit } from '../../services/startup-audit';

const SYMBOL = 'BTCUSDT';
const PENDING_ENTRY_ALGO_ID = '3000000411';
const ENTRY_TRIGGER_PRICE = '52000';
const STOP_LOSS_ALGO_ID = '3000000501';
const UNTRACKED_ALGO_ID = '3000000999';
const EXCHANGE_TIME = 1_782_000_000_000;

const algoOrderOnExchange = (overrides: Partial<FuturesAlgoOrder>): FuturesAlgoOrder => ({
  algoId: PENDING_ENTRY_ALGO_ID,
  clientAlgoId: 'client-algo-id',
  symbol: SYMBOL,
  side: 'BUY',
  positionSide: 'BOTH',
  type: 'STOP_MARKET',
  quantity: '0.01',
  triggerPrice: ENTRY_TRIGGER_PRICE,
  algoStatus: 'NEW',
  reduceOnly: false,
  closePosition: false,
  createTime: EXCHANGE_TIME,
  updateTime: EXCHANGE_TIME,
  ...overrides,
});

const pendingEntryOnExchange = () => algoOrderOnExchange({});

const stopLossOnExchange = () =>
  algoOrderOnExchange({ algoId: STOP_LOSS_ALGO_ID, side: 'SELL', triggerPrice: '48000', reduceOnly: true });

const createWalletThatCancelsOrphans = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id });
  await getTestDatabase()
    .update(autoTradingConfig)
    .set({ autoCancelOrphans: true })
    .where(eq(autoTradingConfig.walletId, wallet.id));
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
    price: ENTRY_TRIGGER_PRICE,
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
    entryPrice: ENTRY_TRIGGER_PRICE,
    limitEntryPrice: ENTRY_TRIGGER_PRICE,
    quantity: '0.01',
    status: 'pending',
    openedAt: new Date(),
    marketType: 'FUTURES',
    leverage: 10,
  });
  return executionId;
};

const createOpenPosition = async (userId: string, walletId: string, stopLossAlgoId: string | null) =>
  createTestTradeExecution({
    userId,
    walletId,
    symbol: SYMBOL,
    side: 'LONG',
    stopLoss: stopLossAlgoId ? '48000' : null,
    stopLossAlgoId,
  });

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const cancelledAlgoIds = (): unknown[] => mockCancelFuturesAlgoOrder.mock.calls.map(([, algoId]) => algoId);

describe('startup audit of a wallet that cancels orphan orders', () => {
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
    mockGetPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: '0.01', entryPrice: '50000', leverage: 1 }]);
    mockGetAccountInfo.mockResolvedValue({ totalWalletBalance: '10000', availableBalance: '10000' });
    mockCancelFuturesAlgoOrder.mockResolvedValue(undefined);
  });

  it('does not cancel the algo order of a pending conditional entry on a symbol with an open position', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    await createOpenPosition(user.id, wallet.id, STOP_LOSS_ALGO_ID);
    const pendingExecutionId = await createPendingConditionalEntry(user.id, wallet.id);
    mockGetOpenAlgoOrders.mockResolvedValue([stopLossOnExchange(), pendingEntryOnExchange()]);

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect(summary?.errors).toEqual([]);
    expect(cancelledAlgoIds()).toEqual([]);
    expect((await readExecution(pendingExecutionId)).status).toBe('pending');
  });

  it('does not link the algo order of a pending conditional entry as the stop loss of an open position without protection', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const openPosition = await createOpenPosition(user.id, wallet.id, null);
    await createPendingConditionalEntry(user.id, wallet.id);
    mockGetOpenAlgoOrders.mockResolvedValue([pendingEntryOnExchange()]);

    await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect((await readExecution(openPosition.id)).stopLossAlgoId).toBeNull();
    expect(cancelledAlgoIds()).toEqual([]);
  });

  it('does not cancel an entry order whose pending execution the same audit run created', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    await createOpenPosition(user.id, wallet.id, STOP_LOSS_ALGO_ID);
    mockGetOpenAlgoOrders.mockResolvedValue([stopLossOnExchange(), pendingEntryOnExchange()]);

    await runStartupAudit({ walletId: wallet.id, checks: ['pending', 'protection'] });

    const adoptedEntries = await getTestDatabase()
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.entryOrderId, PENDING_ENTRY_ALGO_ID)));
    expect(adoptedEntries.map((execution) => execution.status)).toEqual(['pending']);
    expect(cancelledAlgoIds()).toEqual([]);
  });

  it('still cancels an algo order that no execution refers to', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    await createOpenPosition(user.id, wallet.id, STOP_LOSS_ALGO_ID);
    await createPendingConditionalEntry(user.id, wallet.id);
    mockGetOpenAlgoOrders.mockResolvedValue([
      stopLossOnExchange(),
      pendingEntryOnExchange(),
      algoOrderOnExchange({ algoId: UNTRACKED_ALGO_ID, side: 'SELL', triggerPrice: '47000', reduceOnly: true }),
    ]);

    await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect(cancelledAlgoIds()).toEqual([UNTRACKED_ALGO_ID]);
  });
});
