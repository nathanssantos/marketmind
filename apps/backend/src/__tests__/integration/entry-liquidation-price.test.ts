import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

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

vi.mock('../../services/position-sync', () => ({
  positionSyncService: { syncWallet: vi.fn() },
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const ENTRY_ORDER_ID = 912345670001;
const ADD_ORDER_ID = 912345670002;
const ENTRY_ALGO_ID = 4000001122334455;
const QUANTITY = '0.003';
const QUANTITY_AFTER_ADD = '0.006';
const ORDER_PRICE = '49300';
const FILL_PRICE = '49322.1';
const FEE = '0.07398315';
const NO_LIQUIDATION_PRICE = '0';
const LEVERAGE = 10;
const EVENT_TIME = 1_782_000_000_000;

type EntryOrderType = 'LIMIT' | 'MARKET' | 'STOP_MARKET';
type ExchangePositionRow = Awaited<ReturnType<USDMClient['getPositionsV3']>>[number];

const exchange = {
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
};

const crossMarginPosition = (quantity: string): ExchangePositionRow => ({
  symbol: SYMBOL,
  positionSide: 'BOTH',
  positionAmt: quantity,
  entryPrice: FILL_PRICE,
  breakEvenPrice: FILL_PRICE,
  markPrice: FILL_PRICE,
  unRealizedProfit: '0',
  liquidationPrice: NO_LIQUIDATION_PRICE,
  isolatedMargin: '0',
  notional: '147.9',
  isolatedWallet: '0',
  updateTime: EVENT_TIME,
}) as unknown as ExchangePositionRow;

const orderFilled = (orderId: number, type: 'LIMIT' | 'MARKET'): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'entry-order',
    S: 'BUY',
    o: type,
    f: 'GTC',
    q: QUANTITY,
    p: type === 'LIMIT' ? FILL_PRICE : '0',
    ap: FILL_PRICE,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: orderId,
    l: QUANTITY,
    z: QUANTITY,
    L: FILL_PRICE,
    n: FEE,
    N: 'USDT',
    T: EVENT_TIME,
    t: 1,
    rp: '0',
    ps: 'BOTH',
  },
});

const entryAlgoTriggered = (): FuturesAlgoOrderUpdate => ({
  e: 'ALGO_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    aid: ENTRY_ALGO_ID,
    caid: 'client-entry-algo',
    at: 'CONDITIONAL',
    s: SYMBOL,
    S: 'BUY',
    o: 'STOP_MARKET',
    ps: 'BOTH',
    f: 'GTC',
    q: QUANTITY,
    X: 'TRIGGERED',
    ai: String(ENTRY_ORDER_ID),
    ap: '0',
    aq: '0',
    tp: ORDER_PRICE,
    p: '0',
    wt: 'CONTRACT_PRICE',
    R: false,
    cp: false,
    pP: false,
  },
});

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

const storeEntryOrder = async (owner: { userId: string; walletId: string }, order: { id: number; type: EntryOrderType }): Promise<void> => {
  await createTestOrder({
    userId: owner.userId,
    walletId: owner.walletId,
    orderId: String(order.id),
    side: 'BUY',
    type: order.type,
    price: ORDER_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
};

const storeExecution = async (owner: { userId: string; walletId: string }, execution: { status: 'pending' | 'open'; entryOrderId: number; entryOrderType: EntryOrderType }): Promise<string> => {
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: owner.userId,
    walletId: owner.walletId,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: execution.status === 'open' ? FILL_PRICE : ORDER_PRICE,
    limitEntryPrice: execution.status === 'open' ? undefined : ORDER_PRICE,
    quantity: QUANTITY,
    entryOrderId: String(execution.entryOrderId),
    entryOrderType: execution.entryOrderType,
    status: execution.status,
    openedAt: new Date(EVENT_TIME),
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
  return executionId;
};

const readTheOnlyExecutionOf = async (walletId: string) => {
  const executions = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));
  expect(executions).toHaveLength(1);
  return executions[0]!;
};

const expectAStoredLiquidationPriceOfZero = (liquidationPrice: string | null): void => {
  expect(liquidationPrice).not.toBeNull();
  expect(parseFloat(liquidationPrice ?? '')).toBe(0);
};

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const holdTheNextQuantityWrite = (): { reached: Promise<void>; release: () => void } => {
  const pool = getTestDatabase().$client;
  const runQuery = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
  const reached = createDeferred();
  const released = createDeferred();
  const querySpy = vi.spyOn(pool, 'query');
  querySpy.mockImplementation((async (...args: unknown[]) => {
    const text = (args[0] as { text?: string }).text ?? '';
    if (text.startsWith('update "trade_executions"') && text.includes('"quantity"')) {
      querySpy.mockRestore();
      reached.resolve();
      await released.promise;
    }
    return runQuery(...args);
  }) as never);
  return { reached: reached.promise, release: released.resolve };
};

describe('liquidation price of a live futures position when the exchange reports none', () => {
  let stream: BinanceFuturesUserStreamService;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.getPositionsV3.mockResolvedValue([crossMarginPosition(QUANTITY)]);
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [] });
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(() => {
    stream.stop();
  });

  const connect = (walletId: string): void => {
    stream.connections.set(walletId, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: exchange as unknown as USDMClient,
    });
  };

  it('stores zero when a LIMIT entry fills', async () => {
    const { user, wallet } = await createLiveFuturesWallet();
    const owner = { userId: user.id, walletId: wallet.id };
    await storeEntryOrder(owner, { id: ENTRY_ORDER_ID, type: 'LIMIT' });
    await storeExecution(owner, { status: 'pending', entryOrderId: ENTRY_ORDER_ID, entryOrderType: 'LIMIT' });
    connect(wallet.id);

    await handleOrderUpdate(stream, wallet.id, orderFilled(ENTRY_ORDER_ID, 'LIMIT'));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution.status).toBe('open');
    expectAStoredLiquidationPriceOfZero(execution.liquidationPrice);
  });

  it('stores nothing when a LIMIT entry fills and the position cannot be read', async () => {
    const { user, wallet } = await createLiveFuturesWallet();
    const owner = { userId: user.id, walletId: wallet.id };
    await storeEntryOrder(owner, { id: ENTRY_ORDER_ID, type: 'LIMIT' });
    await storeExecution(owner, { status: 'pending', entryOrderId: ENTRY_ORDER_ID, entryOrderType: 'LIMIT' });
    connect(wallet.id);
    exchange.getPositionsV3.mockRejectedValue(new Error('exchange unavailable'));

    await handleOrderUpdate(stream, wallet.id, orderFilled(ENTRY_ORDER_ID, 'LIMIT'));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution).toMatchObject({ status: 'open', liquidationPrice: null });
  });

  it('stores zero when an order of the app fills with no execution tracking it', async () => {
    const { user, wallet } = await createLiveFuturesWallet();
    await storeEntryOrder({ userId: user.id, walletId: wallet.id }, { id: ENTRY_ORDER_ID, type: 'MARKET' });
    connect(wallet.id);

    await handleOrderUpdate(stream, wallet.id, orderFilled(ENTRY_ORDER_ID, 'MARKET'));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution.status).toBe('open');
    expectAStoredLiquidationPriceOfZero(execution.liquidationPrice);
  });

  it('stores zero when the position sync of a triggered conditional entry changes the row', async () => {
    const { user, wallet } = await createLiveFuturesWallet();
    const owner = { userId: user.id, walletId: wallet.id };
    await storeEntryOrder(owner, { id: ENTRY_ALGO_ID, type: 'STOP_MARKET' });
    await storeExecution(owner, { status: 'pending', entryOrderId: ENTRY_ALGO_ID, entryOrderType: 'STOP_MARKET' });
    connect(wallet.id);

    await handleAlgoOrderUpdate(stream, wallet.id, entryAlgoTriggered());

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution.status).toBe('open');
    expect(parseFloat(execution.entryPrice)).toBe(parseFloat(FILL_PRICE));
    expectAStoredLiquidationPriceOfZero(execution.liquidationPrice);
  });

  it('stores zero when an add is merged into the position', async () => {
    const { user, wallet } = await createLiveFuturesWallet();
    const owner = { userId: user.id, walletId: wallet.id };
    await storeEntryOrder(owner, { id: ENTRY_ORDER_ID, type: 'MARKET' });
    await storeExecution(owner, { status: 'open', entryOrderId: ENTRY_ORDER_ID, entryOrderType: 'MARKET' });
    connect(wallet.id);
    exchange.getPositionsV3.mockResolvedValue([crossMarginPosition(QUANTITY_AFTER_ADD)]);

    await handleOrderUpdate(stream, wallet.id, orderFilled(ADD_ORDER_ID, 'MARKET'));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(parseFloat(execution.quantity)).toBe(parseFloat(QUANTITY_AFTER_ADD));
    expectAStoredLiquidationPriceOfZero(execution.liquidationPrice);
  });

  it('keeps the liquidation price stored meanwhile when an add is merged without reading the position', async () => {
    const { user, wallet } = await createLiveFuturesWallet();
    const owner = { userId: user.id, walletId: wallet.id };
    await storeEntryOrder(owner, { id: ENTRY_ORDER_ID, type: 'MARKET' });
    const executionId = await storeExecution(owner, { status: 'open', entryOrderId: ENTRY_ORDER_ID, entryOrderType: 'MARKET' });
    connect(wallet.id);
    exchange.getPositionsV3.mockRejectedValue(new Error('exchange unavailable'));

    const mergeWrite = holdTheNextQuantityWrite();
    const merging = handleOrderUpdate(stream, wallet.id, orderFilled(ADD_ORDER_ID, 'MARKET'));
    await mergeWrite.reached;
    await getTestDatabase().update(tradeExecutions).set({ liquidationPrice: NO_LIQUIDATION_PRICE }).where(eq(tradeExecutions.id, executionId));
    mergeWrite.release();
    await merging;

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(parseFloat(execution.quantity)).toBe(parseFloat(QUANTITY_AFTER_ADD));
    expectAStoredLiquidationPriceOfZero(execution.liquidationPrice);
  });
});
