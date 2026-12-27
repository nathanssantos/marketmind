import { generateNewOrderId } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { orders, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const exchange = {
  getOpenAlgoOrders: vi.fn(),
  getAllOpenOrders: vi.fn(),
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
  getOrder: vi.fn(),
  getAlgoOrder: vi.fn(),
};
const algoOrderBook = createFakeFuturesExchange();

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => exchange),
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({
    getSymbolFilters: vi.fn().mockResolvedValue(new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]])),
  })),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitWalletUpdate: vi.fn(),
    emitRiskAlert: vi.fn(),
    emitTradeNotification: vi.fn(),
    emitPositionClosed: vi.fn(),
  })),
}));

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { logger } from '../../services/logger';
import { OrderSyncService } from '../../services/order-sync';
import { runStartupAudit } from '../../services/startup-audit';

const SYMBOL = 'BTCUSDT';
const ENTRY_ORDER_ID = 912345670000;
const LIMIT_PRICE = '49300';
const QUANTITY = '0.003';
const FILL_PRICE = '49290.5';
const PARTLY_FILLED_QUANTITY = '0.001';
const ORDER_PLACED_BY_ALGO_ID = 912345678901;
const TEN_MINUTES_MS = 600_000;
const FILLED = { status: 'FILLED', executedQty: QUANTITY };
const ATTACHED_STOP_LOSS = '48000';
const LEVERAGE = 10;
const EXCHANGE_TIME = 1_782_000_000_000;

type EntryType = 'LIMIT' | 'STOP_MARKET';
type OrderRow = 'NEW' | 'FILLED';

const orderOnExchange = ({ status, executedQty }: { status: string; executedQty: string }) => ({
  orderId: ENTRY_ORDER_ID,
  symbol: SYMBOL,
  status,
  executedQty,
  origQty: QUANTITY,
  avgPrice: parseFloat(executedQty) > 0 ? FILL_PRICE : '0',
  updateTime: Date.now() - TEN_MINUTES_MS,
});

const algoOrderOnExchange = (algoStatus: string) => ({
  algoId: ENTRY_ORDER_ID,
  clientAlgoId: 'app-entry',
  algoType: 'CONDITIONAL',
  orderType: 'STOP_MARKET',
  symbol: SYMBOL,
  side: 'BUY',
  positionSide: 'BOTH',
  timeInForce: 'GTC',
  quantity: QUANTITY,
  algoStatus,
  actualOrderId: algoStatus === 'FINISHED' ? String(ORDER_PLACED_BY_ALGO_ID) : '',
  actualPrice: FILL_PRICE,
  triggerPrice: LIMIT_PRICE,
  price: '0',
  workingType: 'CONTRACT_PRICE',
  reduceOnly: false,
  closePosition: false,
  priceProtect: false,
});

const letTheExchangeKnow = ({ order, algoOrder }: { order?: ReturnType<typeof orderOnExchange>; algoOrder?: ReturnType<typeof algoOrderOnExchange> }): void => {
  const doesNotExist = Object.assign(new Error('Order does not exist.'), { code: -2013 });
  exchange.getOrder.mockImplementation(async ({ orderId }: { orderId: number }) => {
    if (order?.orderId !== orderId) throw doesNotExist;
    return order;
  });
  exchange.getAlgoOrder.mockImplementation(async ({ algoId }: { algoId: number }) => {
    if (algoOrder?.algoId !== algoId) throw doesNotExist;
    return algoOrder;
  });
};

const syncOrders = async (): Promise<void> => {
  await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
};

const placePendingEntry = async (type: EntryType, orderRow: OrderRow = 'NEW', placedAt = new Date(Date.now() - TEN_MINUTES_MS)) => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  await createTestOrder({
    userId: user.id,
    walletId: wallet.id,
    orderId: String(ENTRY_ORDER_ID),
    symbol: SYMBOL,
    side: 'BUY',
    type,
    price: LIMIT_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: orderRow,
  });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: LIMIT_PRICE,
    limitEntryPrice: LIMIT_PRICE,
    quantity: QUANTITY,
    entryOrderId: String(ENTRY_ORDER_ID),
    entryOrderType: type,
    stopLoss: ATTACHED_STOP_LOSS,
    status: 'pending',
    openedAt: placedAt,
    createdAt: placedAt,
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
  return { wallet, executionId };
};

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const auditPendingEntries = async (walletId: string): Promise<void> => {
  const [summary] = await runStartupAudit({ walletId, checks: ['pending'] });
  expect(summary?.errors).toEqual([]);
};

describe('startup audit of a pending entry whose order left the open orders', () => {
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
    exchange.getOpenAlgoOrders.mockImplementation(async () =>
      (await algoOrderBook.client.getOpenAlgoOrders()).map((order) => ({ ...order, algoId: Number(order.algoId), orderType: order.type })));
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [], assets: [] });
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.getPositionsV3.mockResolvedValue([{
      symbol: SYMBOL,
      positionSide: 'BOTH',
      positionAmt: QUANTITY,
      entryPrice: FILL_PRICE,
      breakEvenPrice: FILL_PRICE,
      markPrice: FILL_PRICE,
      unRealizedProfit: '0',
      liquidationPrice: '41200.5',
      isolatedMargin: '0',
      notional: '147.9',
      isolatedWallet: '0',
      updateTime: EXCHANGE_TIME,
    }]);
  });

  afterEach(() => {
    binanceFuturesUserStreamService.connections.clear();
  });

  it.each<{ type: EntryType; orderRow: OrderRow }>([
    { type: 'LIMIT', orderRow: 'NEW' },
    { type: 'STOP_MARKET', orderRow: 'NEW' },
    { type: 'LIMIT', orderRow: 'FILLED' },
    { type: 'STOP_MARKET', orderRow: 'FILLED' },
  ])('leaves a filled $type entry whose order row is $orderRow to order sync, which opens it with its stop on the exchange', async ({ type, orderRow }) => {
    const { wallet, executionId } = await placePendingEntry(type, orderRow);
    letTheExchangeKnow(type === 'LIMIT' ? { order: orderOnExchange(FILLED) } : { algoOrder: algoOrderOnExchange('FINISHED'), order: { ...orderOnExchange(FILLED), orderId: ORDER_PLACED_BY_ALGO_ID } });

    await auditPendingEntries(wallet.id);
    expect((await readExecution(executionId)).status).toBe('pending');
    await syncOrders();

    const execution = await readExecution(executionId);
    expect(execution.status).toBe('open');
    expect(algoOrderBook.openAlgoOrders('STOP_MARKET').map((stop) => ({ algoId: stop.algoId, quantity: parseFloat(stop.quantity), triggerPrice: parseFloat(stop.triggerPrice ?? '0') }))).toEqual([
      { algoId: execution.stopLossAlgoId, quantity: parseFloat(QUANTITY), triggerPrice: parseFloat(ATTACHED_STOP_LOSS) },
    ]);
  });

  it('leaves to its next pass an entry placed less than five minutes ago whose order row is already closed', async () => {
    const { executionId } = await placePendingEntry('LIMIT', 'FILLED', new Date());
    letTheExchangeKnow({});

    await syncOrders();

    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it('leaves pending an entry whose order was cancelled after a partial fill', async () => {
    const { wallet, executionId } = await placePendingEntry('LIMIT');
    exchange.getOrder.mockResolvedValue(orderOnExchange({ status: 'CANCELED', executedQty: PARTLY_FILLED_QUANTITY }));

    await auditPendingEntries(wallet.id);

    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it('leaves pending an entry whose order could not be read', async () => {
    const { wallet, executionId } = await placePendingEntry('LIMIT');
    exchange.getOrder.mockRejectedValue(new Error('socket hang up'));

    await auditPendingEntries(wallet.id);

    expect((await readExecution(executionId)).status).toBe('pending');
  });

  it.each(['CANCELED', 'EXPIRED', 'EXPIRED_IN_MATCH', 'REJECTED'])('cancels an entry whose LIMIT order ended %s with nothing executed', async (status) => {
    const { wallet, executionId } = await placePendingEntry('LIMIT');
    exchange.getOrder.mockResolvedValue(orderOnExchange({ status, executedQty: '0' }));

    await auditPendingEntries(wallet.id);

    expect((await readExecution(executionId)).status).toBe('cancelled');
  });

  it('cancels an entry whose conditional order was cancelled', async () => {
    const { wallet, executionId } = await placePendingEntry('STOP_MARKET');
    letTheExchangeKnow({ algoOrder: algoOrderOnExchange('CANCELED') });

    await auditPendingEntries(wallet.id);

    expect((await readExecution(executionId)).status).toBe('cancelled');
  });

  it('cancels an entry whose order the exchange no longer knows', async () => {
    const { wallet, executionId } = await placePendingEntry('LIMIT');
    letTheExchangeKnow({});

    await auditPendingEntries(wallet.id);

    expect((await readExecution(executionId)).status).toBe('cancelled');
  });
});

describe('startup audit of an entry whose move was cut by a restart', () => {
  const NEW_ORDER_ID = 912345670001;
  const APP_CLIENT_ID = generateNewOrderId('usdm');

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.getOpenAlgoOrders.mockResolvedValue([]);
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getPositionsV3.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [], assets: [] });
  });

  const letTheNewOrderRest = (type: EntryType, clientOrderId = APP_CLIENT_ID): void => {
    if (type === 'LIMIT') {
      exchange.getAllOpenOrders.mockResolvedValue([{
        ...orderOnExchange({ status: 'NEW', executedQty: '0' }), orderId: NEW_ORDER_ID, clientOrderId, side: 'BUY', type, price: LIMIT_PRICE, reduceOnly: false, closePosition: false,
      }]);
      return;
    }
    exchange.getOpenAlgoOrders.mockResolvedValue([{ ...algoOrderOnExchange('NEW'), algoId: NEW_ORDER_ID, clientAlgoId: clientOrderId }]);
  };

  const entryWithoutOrder = async (type: EntryType) => {
    const entry = await placePendingEntry(type, 'FILLED');
    await getTestDatabase().update(tradeExecutions).set({ entryOrderId: null }).where(eq(tradeExecutions.id, entry.executionId));
    return entry;
  };

  const pendingEntriesOf = (walletId: string) =>
    getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'pending')));

  it.each<EntryType>(['LIMIT', 'STOP_MARKET'])('gives the open %s order back to the entry, which keeps its stop', async (type) => {
    const { wallet, executionId } = await entryWithoutOrder(type);
    letTheNewOrderRest(type);

    await auditPendingEntries(wallet.id);

    const pending = await pendingEntriesOf(wallet.id);
    expect(pending.map((entry) => [entry.id, entry.entryOrderId, parseFloat(entry.stopLoss ?? '0')])).toEqual([[executionId, String(NEW_ORDER_ID), parseFloat(ATTACHED_STOP_LOSS)]]);
    const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, String(NEW_ORDER_ID)));
    expect(parseFloat(order?.stopLossIntent ?? '0')).toBe(parseFloat(ATTACHED_STOP_LOSS));
  });

  it('warns that the stop and target were not recovered when the entry holds none', async () => {
    const { wallet, executionId } = await entryWithoutOrder('LIMIT');
    await getTestDatabase().update(tradeExecutions).set({ stopLoss: null }).where(eq(tradeExecutions.id, executionId));
    letTheNewOrderRest('LIMIT');

    await auditPendingEntries(wallet.id);

    expect((await readExecution(executionId)).entryOrderId).toBe(String(NEW_ORDER_ID));
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ symbol: SYMBOL, executionId }), expect.stringContaining('were not recovered'));
  });

  it('creates an entry of its own for the order when two entries could own it', async () => {
    const { wallet, executionId } = await entryWithoutOrder('LIMIT');
    const twin = await readExecution(executionId);
    await getTestDatabase().insert(tradeExecutions).values({ ...twin, id: generateEntityId() });
    letTheNewOrderRest('LIMIT');

    await auditPendingEntries(wallet.id);

    expect((await pendingEntriesOf(wallet.id)).map((entry) => [entry.entryOrderId, entry.stopLoss === null]).sort()).toEqual(
      [[String(NEW_ORDER_ID), true], [null, false], [null, false]].sort());
  });

  it('creates an entry of its own for an order placed outside the app', async () => {
    const { wallet, executionId } = await entryWithoutOrder('LIMIT');
    letTheNewOrderRest('LIMIT', 'web_order');

    await auditPendingEntries(wallet.id);

    expect((await readExecution(executionId)).entryOrderId).toBeNull();
    expect(await pendingEntriesOf(wallet.id)).toHaveLength(2);
  });
});
