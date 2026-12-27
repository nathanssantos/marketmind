import type { USDMClient, WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const mockEmitPositionUpdate = vi.fn();
const mockEmitTradeNotification = vi.fn();

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: mockEmitPositionUpdate,
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitWalletUpdate: vi.fn(),
    emitRiskAlert: vi.fn(),
    emitTradeNotification: mockEmitTradeNotification,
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
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const ALGO_ID = 4000001122334455;
const TRIGGERED_ORDER_ID = 912345678901;
const STOP_LOSS_ALGO_ID = 4000001122339999;
const STOP_LOSS_ORDER_ID = 912345679999;
const TRIGGER_PRICE = '49300';
const QUANTITY = '0.003';
const FILL_PRICE = '49322.1';
const ENTRY_FEE = '0.07398315';
const EXIT_FEE = '0.07350000';
const COMMISSION_ASSET = 'USDT';
const EXCHANGE_BREAK_EVEN = '49346.76105';
const LIQUIDATION_PRICE = '41200.5';
const NO_LIQUIDATION_PRICE = '0';
const WALLET_BALANCE_BEFORE = '1000';
const WALLET_BALANCE_AFTER_FEE = '999.92601685';
const LEVERAGE = 10;
const EVENT_TIME = 1_782_000_000_000;

type AlgoStatus = FuturesAlgoOrderUpdate['o']['X'];
type ExchangePositionRow = Awaited<ReturnType<USDMClient['getPositionsV3']>>[number];
type ExchangeTradeRow = Awaited<ReturnType<USDMClient['getAccountTrades']>>[number];

const exchange = {
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
};

const openPositionOnExchange = {
  symbol: SYMBOL,
  positionSide: 'BOTH',
  positionAmt: QUANTITY,
  entryPrice: FILL_PRICE,
  breakEvenPrice: EXCHANGE_BREAK_EVEN,
  markPrice: FILL_PRICE,
  unRealizedProfit: '0',
  liquidationPrice: LIQUIDATION_PRICE,
  isolatedMargin: '0',
  notional: '147.9663',
  isolatedWallet: '0',
  updateTime: EVENT_TIME,
} as unknown as ExchangePositionRow;

const tradeOf = (orderId: number, commission: string): ExchangeTradeRow => ({
  symbol: SYMBOL,
  orderId,
  side: 'BUY',
  price: FILL_PRICE,
  qty: QUANTITY,
  commission,
  commissionAsset: COMMISSION_ASSET,
  realizedPnl: '0',
  time: EVENT_TIME,
}) as unknown as ExchangeTradeRow;

const letTheExchangeFillTheEntry = (position: ExchangePositionRow = openPositionOnExchange): void => {
  exchange.getPositionsV3.mockResolvedValue([position]);
  exchange.getAccountTrades.mockImplementation(async ({ orderId }: { orderId: number }) => {
    if (orderId === TRIGGERED_ORDER_ID) return [tradeOf(TRIGGERED_ORDER_ID, ENTRY_FEE)];
    if (orderId === STOP_LOSS_ORDER_ID) return [tradeOf(STOP_LOSS_ORDER_ID, EXIT_FEE)];
    return [];
  });
};

const algoUpdate = (algoId: number, status: AlgoStatus, matchingEngine: { orderId?: number; avgPrice?: string; executedQty?: string } = {}): FuturesAlgoOrderUpdate => ({
  e: 'ALGO_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    aid: algoId,
    caid: `client-${algoId}`,
    at: 'CONDITIONAL',
    s: SYMBOL,
    S: algoId === ALGO_ID ? 'BUY' : 'SELL',
    o: 'STOP_MARKET',
    ps: 'BOTH',
    f: 'GTC',
    q: QUANTITY,
    X: status,
    ai: matchingEngine.orderId ? String(matchingEngine.orderId) : '',
    ap: matchingEngine.avgPrice ?? '0',
    aq: matchingEngine.executedQty ?? '0',
    tp: TRIGGER_PRICE,
    p: '0',
    wt: 'CONTRACT_PRICE',
    R: algoId !== ALGO_ID,
    cp: false,
    pP: false,
  },
});

const triggeredMarketOrderUpdate = (state: 'NEW' | 'FILLED', fillPrice: string = FILL_PRICE): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'triggered-market-order',
    S: 'BUY',
    o: 'MARKET',
    f: 'GTC',
    q: QUANTITY,
    p: '0',
    ap: state === 'FILLED' ? fillPrice : '0',
    sp: '0',
    x: state === 'FILLED' ? 'TRADE' : 'NEW',
    X: state,
    i: TRIGGERED_ORDER_ID,
    l: state === 'FILLED' ? QUANTITY : '0',
    z: state === 'FILLED' ? QUANTITY : '0',
    L: state === 'FILLED' ? fillPrice : '0',
    n: state === 'FILLED' ? ENTRY_FEE : '0',
    N: COMMISSION_ASSET,
    T: EVENT_TIME,
    t: state === 'FILLED' ? 1 : 0,
    rp: '0',
    ps: 'BOTH',
  },
});

const accountUpdateAfterTheFill = (fillPrice: string = FILL_PRICE): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  a: {
    m: 'ORDER',
    B: [{ a: 'USDT', wb: WALLET_BALANCE_AFTER_FEE, cw: WALLET_BALANCE_AFTER_FEE, bc: '0' }],
    P: [{ s: SYMBOL, pa: QUANTITY, ep: fillPrice, bep: EXCHANGE_BREAK_EVEN, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }],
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
    initialBalance: WALLET_BALANCE_BEFORE,
  });
  return { user, wallet };
};

const placeConditionalEntry = async () => {
  const { user, wallet } = await createLiveFuturesWallet();
  await createTestOrder({
    userId: user.id,
    walletId: wallet.id,
    orderId: String(ALGO_ID),
    side: 'BUY',
    type: 'STOP_MARKET',
    price: TRIGGER_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: TRIGGER_PRICE,
    limitEntryPrice: TRIGGER_PRICE,
    quantity: QUANTITY,
    entryOrderId: String(ALGO_ID),
    entryOrderType: 'STOP_MARKET',
    status: 'pending',
    openedAt: new Date(EVENT_TIME),
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
  return { wallet, executionId };
};

const readExecutionsOf = async (walletId: string) =>
  getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));

const expectOpenExecutionWithExchangeFillDetails = async (walletId: string, executionId: string): Promise<void> => {
  const executions = await readExecutionsOf(walletId);
  expect(executions).toHaveLength(1);
  const [execution] = executions;
  expect(execution).toMatchObject({ id: executionId, status: 'open', commissionAsset: COMMISSION_ASSET });
  expect(parseFloat(execution!.entryPrice)).toBe(parseFloat(FILL_PRICE));
  expect(parseFloat(execution!.quantity)).toBe(parseFloat(QUANTITY));
  expect(parseFloat(execution!.entryFee ?? '0')).toBe(parseFloat(ENTRY_FEE));
  expect(parseFloat(execution!.breakevenPrice ?? '0')).toBe(parseFloat(EXCHANGE_BREAK_EVEN));
  expect(parseFloat(execution!.liquidationPrice ?? '0')).toBe(parseFloat(LIQUIDATION_PRICE));
};

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const holdTheNextPositionRead = (position: ExchangePositionRow): { reached: Promise<void>; release: () => void } => {
  const reached = createDeferred();
  const released = createDeferred();
  exchange.getPositionsV3.mockImplementationOnce(async () => {
    reached.resolve();
    await released.promise;
    return [position];
  });
  return { reached: reached.promise, release: released.resolve };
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

describe('conditional entry that fills on a live futures wallet', () => {
  let stream: BinanceFuturesUserStreamService;

  const connect = (walletId: string): void => {
    stream.connections.set(walletId, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: exchange as unknown as USDMClient,
    });
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.getPositionsV3.mockResolvedValue([]);
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [] });
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(() => {
    stream.stop();
  });

  const nextRequestForThePositionLock = (): Promise<void> => {
    const requested = createDeferred();
    const withPyramidLock = stream.withPyramidLock.bind(stream);
    vi.spyOn(stream, 'withPyramidLock').mockImplementationOnce((walletId, symbol, fn) => {
      const running = withPyramidLock(walletId, symbol, fn);
      requested.resolve();
      return running;
    });
    return requested.promise;
  };

  it('stores the entry fee, its asset and the exchange break-even when the fill events arrive before the algo is reported as triggered', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'NEW'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERING'));
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('NEW'));
    letTheExchangeFillTheEntry();
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill());
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));

    await expectOpenExecutionWithExchangeFillDetails(wallet.id, executionId);
    const lastPositionUpdate = mockEmitPositionUpdate.mock.calls.at(-1);
    expect(lastPositionUpdate?.[0]).toBe(wallet.id);
    expect(lastPositionUpdate?.[1]).toMatchObject({ id: executionId, status: 'open', commissionAsset: COMMISSION_ASSET });
    expect(parseFloat(lastPositionUpdate?.[1].entryFee)).toBe(parseFloat(ENTRY_FEE));
    expect(parseFloat(lastPositionUpdate?.[1].breakevenPrice)).toBe(parseFloat(EXCHANGE_BREAK_EVEN));
  });

  it('ends with the same fee and break-even when the algo is reported as triggered before the exchange has filled it', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'NEW'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERING'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('NEW'));
    letTheExchangeFillTheEntry();
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill());
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));

    await expectOpenExecutionWithExchangeFillDetails(wallet.id, executionId);
  });

  it('stores them when only the finished report names the order that filled', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);

    letTheExchangeFillTheEntry();
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill());
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));

    await expectOpenExecutionWithExchangeFillDetails(wallet.id, executionId);
  });

  it('stores them when the finished report is handled before the triggered report has opened the entry', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);

    letTheExchangeFillTheEntry();
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill());
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));

    await expectOpenExecutionWithExchangeFillDetails(wallet.id, executionId);
  });

  it('stores the liquidation price when the entry fills exactly at its trigger price', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);

    letTheExchangeFillTheEntry({ ...openPositionOnExchange, entryPrice: TRIGGER_PRICE });
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill(TRIGGER_PRICE));
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED', TRIGGER_PRICE));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: TRIGGER_PRICE, executedQty: QUANTITY }));

    const [execution] = await readExecutionsOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open' });
    expect(parseFloat(execution!.entryPrice)).toBe(parseFloat(TRIGGER_PRICE));
    expect(parseFloat(execution!.liquidationPrice ?? '0')).toBe(parseFloat(LIQUIDATION_PRICE));
  });

  it('stores a liquidation price of zero when the exchange reports none for the position', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);

    letTheExchangeFillTheEntry({ ...openPositionOnExchange, liquidationPrice: NO_LIQUIDATION_PRICE });
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill());
    await handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));

    const [execution] = await readExecutionsOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open' });
    expect(execution!.liquidationPrice).not.toBeNull();
    expect(parseFloat(execution!.liquidationPrice ?? '')).toBe(0);
  });

  it('keeps the liquidation price the exchange reported when the position sync of the triggered report writes last', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);
    letTheExchangeFillTheEntry({ ...openPositionOnExchange, liquidationPrice: NO_LIQUIDATION_PRICE });

    const positionSyncWrite = holdTheNextQuantityWrite();
    const opening = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await positionSyncWrite.reached;
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));
    positionSyncWrite.release();
    await opening;

    const [execution] = await readExecutionsOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open' });
    expect(parseFloat(execution!.entryPrice)).toBe(parseFloat(FILL_PRICE));
    expect(execution!.liquidationPrice).not.toBeNull();
    expect(parseFloat(execution!.liquidationPrice ?? '')).toBe(0);
  });

  it('stores the entry fee and leaves the liquidation price unset when the position cannot be read', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);
    letTheExchangeFillTheEntry();
    exchange.getPositionsV3.mockRejectedValue(new Error('exchange unavailable'));

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));

    const [execution] = await readExecutionsOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, commissionAsset: COMMISSION_ASSET, liquidationPrice: null, breakevenPrice: null });
    expect(parseFloat(execution!.entryFee ?? '0')).toBe(parseFloat(ENTRY_FEE));
  });

  it('does not announce an add to the position when the fill event lands while the entry is being opened', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);
    letTheExchangeFillTheEntry();
    const positionReadOfTheOpening = holdTheNextPositionRead(openPositionOnExchange);

    const opening = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await positionReadOfTheOpening.reached;
    const fillQueued = nextRequestForThePositionLock();
    const fill = handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED'));
    await fillQueued;
    positionReadOfTheOpening.release();
    await Promise.all([opening, fill]);

    const executions = await readExecutionsOf(wallet.id);
    expect(executions).toHaveLength(1);
    expect(executions[0]).toMatchObject({ id: executionId, status: 'open' });
    expect(parseFloat(executions[0]!.entryPrice)).toBe(parseFloat(FILL_PRICE));
    expect(parseFloat(executions[0]!.quantity)).toBe(parseFloat(QUANTITY));
    const announcedNotifications = mockEmitTradeNotification.mock.calls.map(([, notification]) => notification.type);
    expect(announcedNotifications).not.toContain('POSITION_PYRAMIDED');
  });

  it('never shows the entry at twice its size when the position cannot be read as the fill event lands', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);
    letTheExchangeFillTheEntry();
    const positionReadOfTheOpening = holdTheNextPositionRead(openPositionOnExchange);
    exchange.getPositionsV3.mockRejectedValueOnce(new Error('exchange unavailable'));

    const opening = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await positionReadOfTheOpening.reached;
    const fillQueued = nextRequestForThePositionLock();
    const fill = handleOrderUpdate(stream, wallet.id, triggeredMarketOrderUpdate('FILLED'));
    await fillQueued;
    positionReadOfTheOpening.release();
    await Promise.all([opening, fill]);

    const [execution] = await readExecutionsOf(wallet.id);
    expect(execution).toMatchObject({ id: executionId, status: 'open' });
    expect(parseFloat(execution!.entryPrice)).toBe(parseFloat(FILL_PRICE));
    const shownQuantities = mockEmitPositionUpdate.mock.calls
      .filter(([, position]) => position.id === executionId)
      .map(([, position]) => parseFloat(position.quantity));
    expect(shownQuantities.length).toBeGreaterThan(0);
    expect(new Set(shownQuantities)).toEqual(new Set([parseFloat(QUANTITY)]));
  });

  it('keeps the entry fee when the stop loss of that position triggers and fills later', async () => {
    const { wallet, executionId } = await placeConditionalEntry();
    connect(wallet.id);
    letTheExchangeFillTheEntry();
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'TRIGGERED', { orderId: TRIGGERED_ORDER_ID }));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(ALGO_ID, 'FINISHED', { orderId: TRIGGERED_ORDER_ID, avgPrice: FILL_PRICE, executedQty: QUANTITY }));
    await getTestDatabase()
      .update(tradeExecutions)
      .set({ stopLoss: '48000', stopLossAlgoId: String(STOP_LOSS_ALGO_ID), stopLossIsAlgo: true })
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')));

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate(STOP_LOSS_ALGO_ID, 'FINISHED', { orderId: STOP_LOSS_ORDER_ID, avgPrice: '48000', executedQty: QUANTITY }));

    const [execution] = await readExecutionsOf(wallet.id);
    expect(parseFloat(execution!.entryFee ?? '0')).toBe(parseFloat(ENTRY_FEE));
    expect(exchange.getAccountTrades).not.toHaveBeenCalledWith(expect.objectContaining({ orderId: STOP_LOSS_ORDER_ID }));
  });
});
