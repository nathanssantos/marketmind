import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import {
  createAuthenticatedUser,
  createTestAutoTradingConfig,
  createTestOrder,
  createTestTradeExecution,
  createTestWallet,
} from '../helpers/test-fixtures';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const mockGetPositions = vi.fn();
const mockGetOpenOrders = vi.fn();
const mockGetAccountInfo = vi.fn();
const algoOrderBook = createFakeFuturesExchange();

const exchangeClient = {
  cancelAlgoOrder: ({ algoId }: { algoId: number }) => algoOrderBook.client.cancelAlgoOrder(String(algoId)),
};

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: vi.fn(() => exchangeClient),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
  getOpenAlgoOrders: () => algoOrderBook.client.getOpenAlgoOrders(),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  getOpenOrders: (...args: unknown[]) => mockGetOpenOrders(...args),
  getAccountInfo: (...args: unknown[]) => mockGetAccountInfo(...args),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { runStartupAudit } from '../../services/startup-audit';

const SYMBOL = 'BTCUSDT';
const ENTRY_TRIGGER_PRICE = '52000';
const STOP_LOSS_PRICE = '48000';
const TICKET_STOP_TRIGGER_PRICE = '47500';
const ORDER_QUANTITY = '0.01';

const placeEntryOrderOnExchange = () =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', triggerPrice: ENTRY_TRIGGER_PRICE, quantity: ORDER_QUANTITY });

const placeReduceOnlyStopOnExchange = (triggerPrice: string) =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice, quantity: ORDER_QUANTITY, reduceOnly: true });

const algoOrderIdsOnExchange = (): string[] => algoOrderBook.openAlgoOrders('STOP_MARKET').map((order) => order.algoId);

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
  const entryOrder = placeEntryOrderOnExchange();
  await createTestOrder({
    userId,
    walletId,
    orderId: entryOrder.algoId,
    symbol: SYMBOL,
    side: 'BUY',
    type: 'STOP_MARKET',
    price: ENTRY_TRIGGER_PRICE,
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
    entryPrice: ENTRY_TRIGGER_PRICE,
    limitEntryPrice: ENTRY_TRIGGER_PRICE,
    quantity: ORDER_QUANTITY,
    status: 'pending',
    openedAt: new Date(),
    marketType: 'FUTURES',
    leverage: 10,
  });
  return { executionId, entryAlgoId: entryOrder.algoId };
};

const createOpenPositionWithLinkedStop = async (userId: string, walletId: string) => {
  const stopOrder = placeReduceOnlyStopOnExchange(STOP_LOSS_PRICE);
  const execution = await createTestTradeExecution({
    userId,
    walletId,
    symbol: SYMBOL,
    side: 'LONG',
    stopLoss: STOP_LOSS_PRICE,
    stopLossAlgoId: stopOrder.algoId,
  });
  return { execution, stopLossAlgoId: stopOrder.algoId };
};

const placeTicketStop = async (userId: string, walletId: string) => {
  const ticketOrder = placeReduceOnlyStopOnExchange(TICKET_STOP_TRIGGER_PRICE);
  await createTestOrder({
    userId,
    walletId,
    orderId: ticketOrder.algoId,
    symbol: SYMBOL,
    side: 'SELL',
    type: 'STOP_MARKET',
    price: TICKET_STOP_TRIGGER_PRICE,
    origQty: ORDER_QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
  return ticketOrder.algoId;
};

const createOpenPositionWithoutProtection = async (userId: string, walletId: string) =>
  createTestTradeExecution({ userId, walletId, symbol: SYMBOL, side: 'LONG' });

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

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
    algoOrderBook.reset();
    mockGetOpenOrders.mockResolvedValue([]);
    mockGetPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: ORDER_QUANTITY, entryPrice: '50000', leverage: 1 }]);
    mockGetAccountInfo.mockResolvedValue({ totalWalletBalance: '10000', availableBalance: '10000' });
  });

  it('leaves the algo order of a pending conditional entry on the exchange when its symbol has an open position', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const { stopLossAlgoId } = await createOpenPositionWithLinkedStop(user.id, wallet.id);
    const { executionId, entryAlgoId } = await createPendingConditionalEntry(user.id, wallet.id);

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect(summary?.errors).toEqual([]);
    expect(algoOrderIdsOnExchange()).toEqual([stopLossAlgoId, entryAlgoId]);
    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it('does not link the algo order of a pending conditional entry as the stop loss of an open position without protection', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const openPosition = await createOpenPositionWithoutProtection(user.id, wallet.id);
    const { entryAlgoId } = await createPendingConditionalEntry(user.id, wallet.id);

    await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect((await readExecution(openPosition.id)).stopLossAlgoId).toBeNull();
    expect(algoOrderIdsOnExchange()).toEqual([entryAlgoId]);
  });

  it('leaves on the exchange an entry order whose pending execution the same audit run created', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const { stopLossAlgoId } = await createOpenPositionWithLinkedStop(user.id, wallet.id);
    const entryOrder = placeEntryOrderOnExchange();

    await runStartupAudit({ walletId: wallet.id, checks: ['pending', 'protection'] });

    const adoptedEntries = await getTestDatabase()
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.entryOrderId, entryOrder.algoId)));
    expect(adoptedEntries.map((execution) => execution.status)).toEqual(['pending']);
    expect(algoOrderIdsOnExchange()).toEqual([stopLossAlgoId, entryOrder.algoId]);
  });

  it('leaves a reduce-only order placed from the ticket on the exchange when its symbol has an open position', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const { stopLossAlgoId } = await createOpenPositionWithLinkedStop(user.id, wallet.id);
    const ticketAlgoId = await placeTicketStop(user.id, wallet.id);

    await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect(algoOrderIdsOnExchange()).toEqual([stopLossAlgoId, ticketAlgoId]);
  });

  it('does not link an order placed from the ticket as the stop loss of an open position without protection', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const openPosition = await createOpenPositionWithoutProtection(user.id, wallet.id);
    const ticketAlgoId = await placeTicketStop(user.id, wallet.id);

    await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect((await readExecution(openPosition.id)).stopLossAlgoId).toBeNull();
    expect(algoOrderIdsOnExchange()).toEqual([ticketAlgoId]);
  });

  it.each([
    { origin: 'was placed by hand on the exchange', clientAlgoId: 'web_a1B2c3D4e5F6' },
    { origin: 'has a client id the exchange does not report', clientAlgoId: '' },
  ])('reports an algo order without an execution that $origin and leaves it on the exchange, next to one of the app that it takes off', async ({ clientAlgoId }) => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const { stopLossAlgoId } = await createOpenPositionWithLinkedStop(user.id, wallet.id);
    placeReduceOnlyStopOnExchange('47000');
    const foreignOrder = algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: '46000', quantity: ORDER_QUANTITY, reduceOnly: true, clientAlgoId });

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect(algoOrderIdsOnExchange()).toEqual([stopLossAlgoId, foreignOrder.algoId]);
    expect(summary?.warnings).toEqual([expect.stringContaining(foreignOrder.algoId)]);
    expect(summary?.fixed).toBe(1);
  });

  it('still takes off the exchange an algo order that no execution refers to', async () => {
    const { user, wallet } = await createWalletThatCancelsOrphans();
    const { stopLossAlgoId } = await createOpenPositionWithLinkedStop(user.id, wallet.id);
    const { entryAlgoId } = await createPendingConditionalEntry(user.id, wallet.id);
    placeReduceOnlyStopOnExchange('47000');

    await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

    expect(algoOrderIdsOnExchange()).toEqual([stopLossAlgoId, entryAlgoId]);
  });
});
