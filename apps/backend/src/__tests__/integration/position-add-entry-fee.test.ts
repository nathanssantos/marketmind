import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const mockEmitPositionUpdate = vi.fn();

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: mockEmitPositionUpdate,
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

vi.mock('../../services/position-monitor/price-service', () => ({
  getCurrentPrice: vi.fn(async () => PRICE_BELOW_THE_ADD_LIMIT),
  updatePrice: vi.fn(),
  invalidatePriceCache: vi.fn(),
}));

vi.mock('../../services/watcher-batch-logger', () => ({
  outputPendingOrdersCheckResults: vi.fn(),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { checkPendingOrders } from '../../services/position-monitor/pending-orders';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const FIRST_ENTRY_ALGO_ID = 4000001122334455;
const LIMIT_ADD_ORDER_ID = 912345670101;
const MARKET_ADD_ORDER_ID = 912345670202;
const ADD_ALGO_ID = 4000001122336677;
const ALGO_ADD_FILL_ORDER_ID = 912345670303;
const ENTRY_QUANTITY = '0.003';
const ENTRY_PRICE = '49322.1';
const ENTRY_FEE = '0.07398315';
const ADD_QUANTITY = '0.003';
const ADD_PRICE = '49328.2';
const PRICE_BELOW_THE_ADD_LIMIT = 49288;
const LIMIT_ADD_FEE = '0.02959692';
const MARKET_ADD_FIRST_TRADE_FEE = '0.0493282';
const MARKET_ADD_LAST_TRADE_FEE = '0.0246641';
const MARKET_ADD_FEE = 0.0739923;
const BNB_ADD_FEE = '0.00004';
const POSITION_QUANTITY_AFTER_ADD = '0.006';
const POSITION_ENTRY_AFTER_ADD = '49325.15';
const BREAK_EVEN_AFTER_ADD = '49342.41';
const LEVERAGE = 10;
const EVENT_TIME = 1_782_000_000_000;
const FEE_PRECISION = 8;

type ExchangePositionRow = Awaited<ReturnType<USDMClient['getPositionsV3']>>[number];
type ExchangeTradeRow = Awaited<ReturnType<USDMClient['getAccountTrades']>>[number];

const exchange = {
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
};

const positionAfterTheAdd = {
  symbol: SYMBOL,
  positionSide: 'BOTH',
  positionAmt: POSITION_QUANTITY_AFTER_ADD,
  entryPrice: POSITION_ENTRY_AFTER_ADD,
  breakEvenPrice: BREAK_EVEN_AFTER_ADD,
  markPrice: ADD_PRICE,
  unRealizedProfit: '0',
  liquidationPrice: '0',
  isolatedMargin: '0',
  notional: '295.9509',
  isolatedWallet: '0',
  updateTime: EVENT_TIME,
} as unknown as ExchangePositionRow;

const tradeOf = (orderId: number, quantity: string, commission: string, commissionAsset: string): ExchangeTradeRow => ({
  symbol: SYMBOL,
  orderId,
  side: 'BUY',
  price: ADD_PRICE,
  qty: quantity,
  commission,
  commissionAsset,
  realizedPnl: '0',
  time: EVENT_TIME,
}) as unknown as ExchangeTradeRow;

const letTheExchangeReportTheTrades = (tradesByOrder: Record<number, ExchangeTradeRow[]>): void => {
  exchange.getAccountTrades.mockImplementation(async ({ orderId }: { orderId: number }) => tradesByOrder[orderId] ?? []);
};

const addOrderFilled = (order: { id: number; type: 'LIMIT' | 'MARKET'; lastTradeFee: string; feeAsset: string }): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'position-add',
    S: 'BUY',
    o: order.type,
    f: 'GTC',
    q: ADD_QUANTITY,
    p: order.type === 'LIMIT' ? ADD_PRICE : '0',
    ap: ADD_PRICE,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: order.id,
    l: ADD_QUANTITY,
    z: ADD_QUANTITY,
    L: ADD_PRICE,
    n: order.lastTradeFee,
    N: order.feeAsset,
    T: EVENT_TIME,
    t: 1,
    rp: '0',
    ps: 'BOTH',
  },
});

const accountUpdateAfterTheAdd = (): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  a: {
    m: 'ORDER',
    B: [{ a: 'USDT', wb: '999.9', cw: '999.9', bc: '0' }],
    P: [{ s: SYMBOL, pa: POSITION_QUANTITY_AFTER_ADD, ep: POSITION_ENTRY_AFTER_ADD, bep: BREAK_EVEN_AFTER_ADD, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }],
  },
});

const addAlgoUpdate = (status: FuturesAlgoOrderUpdate['o']['X']): FuturesAlgoOrderUpdate => ({
  e: 'ALGO_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    aid: ADD_ALGO_ID,
    caid: 'client-add-algo',
    at: 'CONDITIONAL',
    s: SYMBOL,
    S: 'BUY',
    o: 'STOP_MARKET',
    ps: 'BOTH',
    f: 'GTC',
    q: ADD_QUANTITY,
    X: status,
    ai: String(ALGO_ADD_FILL_ORDER_ID),
    ap: ADD_PRICE,
    aq: ADD_QUANTITY,
    tp: ADD_PRICE,
    p: '0',
    wt: 'CONTRACT_PRICE',
    R: false,
    cp: false,
    pP: false,
  },
});

interface StoredEntryFee {
  entryFee: string | null;
  commissionAsset: string | null;
}

const openPosition = async (stored: StoredEntryFee) => {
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
    orderId: String(FIRST_ENTRY_ALGO_ID),
    side: 'BUY',
    type: 'STOP_MARKET',
    price: ENTRY_PRICE,
    origQty: ENTRY_QUANTITY,
    executedQty: ENTRY_QUANTITY,
    status: 'FILLED',
  });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: ENTRY_QUANTITY,
    entryOrderId: String(FIRST_ENTRY_ALGO_ID),
    entryOrderType: 'STOP_MARKET',
    entryFee: stored.entryFee,
    commissionAsset: stored.commissionAsset,
    status: 'open',
    openedAt: new Date(EVENT_TIME),
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
  return { user, wallet, executionId };
};

const placePendingAdd = async (owner: { userId: string; walletId: string }, add: { orderId: number; type: 'LIMIT' | 'STOP_MARKET' }): Promise<void> => {
  await createTestOrder({
    userId: owner.userId,
    walletId: owner.walletId,
    orderId: String(add.orderId),
    side: 'BUY',
    type: add.type,
    price: ADD_PRICE,
    origQty: ADD_QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
  await getTestDatabase().insert(tradeExecutions).values({
    id: generateEntityId(),
    userId: owner.userId,
    walletId: owner.walletId,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ADD_PRICE,
    limitEntryPrice: ADD_PRICE,
    quantity: ADD_QUANTITY,
    entryOrderId: String(add.orderId),
    entryOrderType: add.type,
    status: 'pending',
    openedAt: new Date(EVENT_TIME),
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
};

const readTheOnlyExecutionOf = async (walletId: string) => {
  const executions = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));
  expect(executions).toHaveLength(1);
  return executions[0]!;
};

describe('entry fee of a live futures position after an add', () => {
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
    exchange.getPositionsV3.mockResolvedValue([positionAfterTheAdd]);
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

  it('adds the fee of a LIMIT add to the stored entry fee', async () => {
    const { user, wallet, executionId } = await openPosition({ entryFee: ENTRY_FEE, commissionAsset: 'USDT' });
    await placePendingAdd({ userId: user.id, walletId: wallet.id }, { orderId: LIMIT_ADD_ORDER_ID, type: 'LIMIT' });
    connect(wallet.id);
    letTheExchangeReportTheTrades({ [LIMIT_ADD_ORDER_ID]: [tradeOf(LIMIT_ADD_ORDER_ID, ADD_QUANTITY, LIMIT_ADD_FEE, 'USDT')] });

    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheAdd());
    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: LIMIT_ADD_ORDER_ID, type: 'LIMIT', lastTradeFee: LIMIT_ADD_FEE, feeAsset: 'USDT' }));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open', commissionAsset: 'USDT' });
    expect(parseFloat(execution.quantity)).toBe(parseFloat(POSITION_QUANTITY_AFTER_ADD));
    expect(parseFloat(execution.entryPrice)).toBe(parseFloat(POSITION_ENTRY_AFTER_ADD));
    expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(parseFloat(ENTRY_FEE) + parseFloat(LIMIT_ADD_FEE), FEE_PRECISION);
    const lastUpdateWithTheFee = mockEmitPositionUpdate.mock.calls.filter(([, position]) => position.id === executionId && position.entryFee).at(-1);
    expect(parseFloat(lastUpdateWithTheFee?.[1].entryFee)).toBeCloseTo(parseFloat(ENTRY_FEE) + parseFloat(LIMIT_ADD_FEE), FEE_PRECISION);
  });

  it('never shows a pending LIMIT add as a second open position while its fill event is late', async () => {
    const { user, wallet, executionId } = await openPosition({ entryFee: ENTRY_FEE, commissionAsset: 'USDT' });
    await placePendingAdd({ userId: user.id, walletId: wallet.id }, { orderId: LIMIT_ADD_ORDER_ID, type: 'LIMIT' });
    connect(wallet.id);
    letTheExchangeReportTheTrades({ [LIMIT_ADD_ORDER_ID]: [tradeOf(LIMIT_ADD_ORDER_ID, ADD_QUANTITY, LIMIT_ADD_FEE, 'USDT')] });

    await checkPendingOrders();

    const whileTheEventIsLate = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    expect(whileTheEventIsLate.map((execution) => execution.status).sort()).toEqual(['open', 'pending']);

    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheAdd());
    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: LIMIT_ADD_ORDER_ID, type: 'LIMIT', lastTradeFee: LIMIT_ADD_FEE, feeAsset: 'USDT' }));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open' });
    expect(parseFloat(execution.quantity)).toBe(parseFloat(POSITION_QUANTITY_AFTER_ADD));
  });

  it('adds the fee of every trade of a MARKET add, not only the last one the fill event carries', async () => {
    const { wallet, executionId } = await openPosition({ entryFee: ENTRY_FEE, commissionAsset: 'USDT' });
    connect(wallet.id);
    letTheExchangeReportTheTrades({
      [MARKET_ADD_ORDER_ID]: [
        tradeOf(MARKET_ADD_ORDER_ID, '0.002', MARKET_ADD_FIRST_TRADE_FEE, 'USDT'),
        tradeOf(MARKET_ADD_ORDER_ID, '0.001', MARKET_ADD_LAST_TRADE_FEE, 'USDT'),
      ],
    });

    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheAdd());
    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: MARKET_ADD_ORDER_ID, type: 'MARKET', lastTradeFee: MARKET_ADD_LAST_TRADE_FEE, feeAsset: 'USDT' }));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open', commissionAsset: 'USDT' });
    expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(parseFloat(ENTRY_FEE) + MARKET_ADD_FEE, FEE_PRECISION);
  });

  it('falls back to the fee the fill event carries when the trades of the add cannot be read', async () => {
    const { wallet } = await openPosition({ entryFee: ENTRY_FEE, commissionAsset: 'USDT' });
    connect(wallet.id);
    exchange.getAccountTrades.mockRejectedValue(new Error('exchange unavailable'));

    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: MARKET_ADD_ORDER_ID, type: 'MARKET', lastTradeFee: MARKET_ADD_LAST_TRADE_FEE, feeAsset: 'USDT' }));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(parseFloat(ENTRY_FEE) + parseFloat(MARKET_ADD_LAST_TRADE_FEE), FEE_PRECISION);
  });

  it('counts the fee of an algo add once when its fill event arrives before the algo reports', async () => {
    const { user, wallet, executionId } = await openPosition({ entryFee: ENTRY_FEE, commissionAsset: 'USDT' });
    await placePendingAdd({ userId: user.id, walletId: wallet.id }, { orderId: ADD_ALGO_ID, type: 'STOP_MARKET' });
    connect(wallet.id);
    letTheExchangeReportTheTrades({ [ALGO_ADD_FILL_ORDER_ID]: [tradeOf(ALGO_ADD_FILL_ORDER_ID, ADD_QUANTITY, LIMIT_ADD_FEE, 'USDT')] });

    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheAdd());
    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: ALGO_ADD_FILL_ORDER_ID, type: 'MARKET', lastTradeFee: LIMIT_ADD_FEE, feeAsset: 'USDT' }));
    await handleAlgoOrderUpdate(stream, wallet.id, addAlgoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, addAlgoUpdate('FINISHED'));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open' });
    expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(parseFloat(ENTRY_FEE) + parseFloat(LIMIT_ADD_FEE), FEE_PRECISION);
  });

  it('stores the fee of the add alone when the position was opened without a stored entry fee', async () => {
    const { wallet } = await openPosition({ entryFee: null, commissionAsset: null });
    connect(wallet.id);
    letTheExchangeReportTheTrades({ [MARKET_ADD_ORDER_ID]: [tradeOf(MARKET_ADD_ORDER_ID, ADD_QUANTITY, LIMIT_ADD_FEE, 'USDT')] });

    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: MARKET_ADD_ORDER_ID, type: 'MARKET', lastTradeFee: LIMIT_ADD_FEE, feeAsset: 'USDT' }));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution.commissionAsset).toBe('USDT');
    expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(parseFloat(LIMIT_ADD_FEE), FEE_PRECISION);
  });

  it('reads a stored fee with no asset as USDT and adds a USDT fee to it', async () => {
    const { wallet } = await openPosition({ entryFee: ENTRY_FEE, commissionAsset: null });
    connect(wallet.id);
    letTheExchangeReportTheTrades({ [MARKET_ADD_ORDER_ID]: [tradeOf(MARKET_ADD_ORDER_ID, ADD_QUANTITY, LIMIT_ADD_FEE, 'USDT')] });

    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: MARKET_ADD_ORDER_ID, type: 'MARKET', lastTradeFee: LIMIT_ADD_FEE, feeAsset: 'USDT' }));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(execution.commissionAsset).toBe('USDT');
    expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(parseFloat(ENTRY_FEE) + parseFloat(LIMIT_ADD_FEE), FEE_PRECISION);
  });

  it.each<StoredEntryFee>([
    { entryFee: ENTRY_FEE, commissionAsset: 'USDT' },
    { entryFee: ENTRY_FEE, commissionAsset: null },
  ])('leaves a stored fee of $entryFee in $commissionAsset untouched when the add paid its fee in BNB', async (stored) => {
    const { wallet } = await openPosition(stored);
    connect(wallet.id);
    letTheExchangeReportTheTrades({ [MARKET_ADD_ORDER_ID]: [tradeOf(MARKET_ADD_ORDER_ID, ADD_QUANTITY, BNB_ADD_FEE, 'BNB')] });

    await handleOrderUpdate(stream, wallet.id, addOrderFilled({ id: MARKET_ADD_ORDER_ID, type: 'MARKET', lastTradeFee: BNB_ADD_FEE, feeAsset: 'BNB' }));

    const execution = await readTheOnlyExecutionOf(wallet.id);
    expect(parseFloat(execution.quantity)).toBe(parseFloat(POSITION_QUANTITY_AFTER_ADD));
    expect(execution.commissionAsset).toBe(stored.commissionAsset);
    expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(parseFloat(ENTRY_FEE), FEE_PRECISION);
  });
});
