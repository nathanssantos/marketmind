import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';
import { orders, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

interface AlgoBookOrder {
  algoId: string;
  symbol: string;
  side: string;
  type: string;
  triggerPrice: string;
  quantity: string;
  reduceOnly: boolean;
}

const { algoBook, algoSubmissions, refusedAlgoTypes, placementGate } = vi.hoisted(() => ({
  algoBook: [] as AlgoBookOrder[],
  algoSubmissions: [] as string[],
  refusedAlgoTypes: new Set<string>(),
  placementGate: { hold: async (): Promise<void> => {} },
}));

const mockEmitRiskAlert = vi.fn();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: vi.fn(() => ({
    submitAlgoOrder: async (params: { symbol: string; side: string; type: string; triggerPrice: string; quantity: string; reduceOnly?: boolean }) => {
      algoSubmissions.push(params.type);
      await placementGate.hold();
      if (refusedAlgoTypes.has(params.type)) throw { code: -2021, msg: 'Order would immediately trigger.' };
      const order: AlgoBookOrder = {
        algoId: String(7_000_000_000 + algoBook.length + 1),
        symbol: params.symbol,
        side: params.side,
        type: params.type,
        triggerPrice: params.triggerPrice,
        quantity: params.quantity,
        reduceOnly: params.reduceOnly === true,
      };
      algoBook.push(order);
      return { ...order, createTime: 1, updateTime: 1 };
    },
    getOpenAlgoOrders: async (symbol: string) => algoBook.filter((order) => order.symbol === symbol),
    cancelAlgoOrder: async (algoId: string) => {
      const index = algoBook.findIndex((order) => order.algoId === algoId);
      if (index >= 0) algoBook.splice(index, 1);
    },
  })),
}));

vi.mock('../../services/min-notional-filter', () => ({
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([['BTCUSDT', { tickSize: 0.1, stepSize: 0.001 }]]),
  }),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitWalletUpdate: vi.fn(),
    emitRiskAlert: mockEmitRiskAlert,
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
import { executeDebouncedSlTpUpdate, type ProtectionResizeOutcome } from '../../services/user-stream/debounced-sltp-update';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const ALGO_ID = 4000001122334455;
const TRIGGERED_ORDER_ID = 912345678901;
const TRIGGER_PRICE = '49300';
const PRICE_AWAY_FROM_TRIGGER = '49322.1';
const QUANTITY = '0.003';
const PARTLY_FILLED_QUANTITY = '0.001';
const ADD_ORDER_ID = 912345678902;
const QUANTITY_AFTER_ADD = '0.006';
const STOP_LOSS = '48800';
const TAKE_PROFIT = '50300';
const ENTRY_FEE = '0.07398315';
const LEVERAGE = 10;
const EVENT_TIME = 1_782_000_000_000;

type ProtectionMode = 'OCO' | 'INDEPENDENT';
type AlgoStatus = FuturesAlgoOrderUpdate['o']['X'];
type ExchangePositionRow = Awaited<ReturnType<USDMClient['getPositionsV3']>>[number];
type ExchangeTradeRow = Awaited<ReturnType<USDMClient['getAccountTrades']>>[number];

const exchange = {
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
};

const positionFilledAt = (fillPrice: string, quantity: string = QUANTITY): ExchangePositionRow => ({
  symbol: SYMBOL,
  positionSide: 'BOTH',
  positionAmt: quantity,
  entryPrice: fillPrice,
  breakEvenPrice: fillPrice,
  markPrice: fillPrice,
  unRealizedProfit: '0',
  liquidationPrice: '0',
  isolatedMargin: '0',
  notional: '147.9',
  isolatedWallet: '0',
  updateTime: EVENT_TIME,
}) as unknown as ExchangePositionRow;

const letTheExchangeFillTheEntryAt = (fillPrice: string): void => {
  exchange.getPositionsV3.mockResolvedValue([positionFilledAt(fillPrice)]);
  exchange.getAccountTrades.mockResolvedValue([{
    symbol: SYMBOL,
    orderId: TRIGGERED_ORDER_ID,
    side: 'BUY',
    price: fillPrice,
    qty: QUANTITY,
    commission: ENTRY_FEE,
    commissionAsset: 'USDT',
    realizedPnl: '0',
    time: EVENT_TIME,
  } as unknown as ExchangeTradeRow]);
};

const algoUpdate = (status: AlgoStatus): FuturesAlgoOrderUpdate => ({
  e: 'ALGO_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    aid: ALGO_ID,
    caid: 'client-entry-algo',
    at: 'CONDITIONAL',
    s: SYMBOL,
    S: 'BUY',
    o: 'STOP_MARKET',
    ps: 'BOTH',
    f: 'GTC',
    q: QUANTITY,
    X: status,
    ai: String(TRIGGERED_ORDER_ID),
    ap: '0',
    aq: QUANTITY,
    tp: TRIGGER_PRICE,
    p: '0',
    wt: 'CONTRACT_PRICE',
    R: false,
    cp: false,
    pP: false,
  },
});

const marketOrderFilledAt = (fillPrice: string, orderId: number = TRIGGERED_ORDER_ID): FuturesOrderUpdate => ({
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
    ap: fillPrice,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: orderId,
    l: QUANTITY,
    z: QUANTITY,
    L: fillPrice,
    n: ENTRY_FEE,
    N: 'USDT',
    T: EVENT_TIME,
    t: 1,
    rp: '0',
    ps: 'BOTH',
  },
});

const accountUpdateAfterTheFillAt = (fillPrice: string): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  a: {
    m: 'ORDER',
    B: [{ a: 'USDT', wb: '999.9', cw: '999.9', bc: '0' }],
    P: [{ s: SYMBOL, pa: QUANTITY, ep: fillPrice, bep: fillPrice, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }],
  },
});

interface AttachedProtection {
  stopLoss?: string;
  takeProfit?: string;
  mode?: ProtectionMode;
}

const placeConditionalEntry = async (protection: AttachedProtection) => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  const hasProtection = protection.stopLoss !== undefined || protection.takeProfit !== undefined;
  const mode = protection.mode ?? 'OCO';
  await getTestDatabase().insert(orders).values({
    orderId: String(ALGO_ID),
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'BUY',
    type: 'STOP_MARKET',
    price: TRIGGER_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
    marketType: 'FUTURES',
    time: EVENT_TIME,
    updateTime: EVENT_TIME,
    stopLossIntent: protection.stopLoss,
    takeProfitIntent: protection.takeProfit,
    protectionMode: hasProtection ? mode : undefined,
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
    stopLoss: mode === 'OCO' ? protection.stopLoss : undefined,
    takeProfit: mode === 'OCO' ? protection.takeProfit : undefined,
    status: 'pending',
    openedAt: new Date(EVENT_TIME),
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

const stopsOnTheExchange = (): AlgoBookOrder[] => algoBook.filter((order) => order.type === 'STOP_MARKET' && order.reduceOnly);
const targetsOnTheExchange = (): AlgoBookOrder[] => algoBook.filter((order) => order.type === 'TAKE_PROFIT_MARKET' && order.reduceOnly);

const expectExactlyOneStopAndOneTarget = (quantity: string = QUANTITY): { stop: AlgoBookOrder; target: AlgoBookOrder } => {
  expect(stopsOnTheExchange()).toHaveLength(1);
  expect(targetsOnTheExchange()).toHaveLength(1);
  const [stop] = stopsOnTheExchange();
  const [target] = targetsOnTheExchange();
  expect(stop).toMatchObject({ symbol: SYMBOL, side: 'SELL' });
  expect(parseFloat(stop!.triggerPrice)).toBe(parseFloat(STOP_LOSS));
  expect(parseFloat(stop!.quantity)).toBe(parseFloat(quantity));
  expect(target).toMatchObject({ symbol: SYMBOL, side: 'SELL' });
  expect(parseFloat(target!.triggerPrice)).toBe(parseFloat(TAKE_PROFIT));
  expect(parseFloat(target!.quantity)).toBe(parseFloat(quantity));
  return { stop: stop!, target: target! };
};

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

describe('protection of a conditional entry that opens on a live futures wallet', () => {
  let stream: BinanceFuturesUserStreamService;
  let scheduledProtectionUpdates: Array<{ executionId: string; walletId: string; symbol: string }>;
  let protectionUpdatesScheduled: number;
  let protectionOrdersPlacedWhenAskedToResize: number[];

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    algoBook.length = 0;
    algoSubmissions.length = 0;
    refusedAlgoTypes.clear();
    placementGate.hold = async () => {};
    exchange.getPositionsV3.mockResolvedValue([]);
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [] });
    stream = new BinanceFuturesUserStreamService();
    scheduledProtectionUpdates = [];
    protectionUpdatesScheduled = 0;
    protectionOrdersPlacedWhenAskedToResize = [];
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId, walletId, symbol) => {
      protectionUpdatesScheduled += 1;
      protectionOrdersPlacedWhenAskedToResize.push(algoBook.length);
      scheduledProtectionUpdates.push({ executionId, walletId, symbol });
    });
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

  const runTheScheduledProtectionUpdates = async (): Promise<ProtectionResizeOutcome[]> => {
    const lastPerPosition = new Map(scheduledProtectionUpdates.map((update) => [`${update.walletId}:${update.symbol}`, update]));
    scheduledProtectionUpdates = [];
    const outcomes: ProtectionResizeOutcome[] = [];
    for (const update of lastPerPosition.values()) {
      outcomes.push(await executeDebouncedSlTpUpdate(stream, update.executionId, update.walletId, update.symbol));
    }
    return outcomes;
  };

  const expectTheRowToNameTheOrdersOnTheExchange = async (executionId: string): Promise<void> => {
    const { stop, target } = expectExactlyOneStopAndOneTarget();
    const execution = await readExecution(executionId);
    expect(execution).toMatchObject({ status: 'open', stopLossAlgoId: stop.algoId, takeProfitAlgoId: target.algoId });
  };

  const expectOneStopAndOneTargetSubmittedOnce = async (executionId: string): Promise<void> => {
    await expectTheRowToNameTheOrdersOnTheExchange(executionId);
    expect([...algoSubmissions].sort()).toEqual(['STOP_MARKET', 'TAKE_PROFIT_MARKET']);
  };

  const expectOneStopAndOneTargetPlacedOnce = async (executionId: string): Promise<void> => {
    await expectOneStopAndOneTargetSubmittedOnce(executionId);
    expect(protectionUpdatesScheduled).toBe(0);
  };

  it('places the stop and the target when the entry fills exactly at its trigger price', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(TRIGGER_PRICE);

    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFillAt(TRIGGER_PRICE));
    await handleOrderUpdate(stream, wallet.id, marketOrderFilledAt(TRIGGER_PRICE));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
  });

  it('places the stop and the target once when the entry fills away from its trigger price', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(PRICE_AWAY_FROM_TRIGGER);

    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFillAt(PRICE_AWAY_FROM_TRIGGER));
    await handleOrderUpdate(stream, wallet.id, marketOrderFilledAt(PRICE_AWAY_FROM_TRIGGER));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
  });

  it.each([TRIGGER_PRICE, PRICE_AWAY_FROM_TRIGGER])('places them once when the finished report is handled before the triggered one and the fill is at %s', async (fillPrice) => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(fillPrice);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
  });

  it('places them once when the finished report is handled while the triggered one is reading the position', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(TRIGGER_PRICE);
    const positionRead = createDeferred();
    const positionReadReached = createDeferred();
    exchange.getPositionsV3.mockImplementationOnce(async () => {
      positionReadReached.resolve();
      await positionRead.promise;
      return [positionFilledAt(TRIGGER_PRICE)];
    });

    const opening = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await positionReadReached.promise;
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    positionRead.resolve();
    await opening;
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
  });

  it('places them once when the fill event lands while the entry is being opened', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(PRICE_AWAY_FROM_TRIGGER);
    const positionRead = createDeferred();
    const positionReadReached = createDeferred();
    exchange.getPositionsV3.mockImplementationOnce(async () => {
      positionReadReached.resolve();
      await positionRead.promise;
      return [positionFilledAt(PRICE_AWAY_FROM_TRIGGER)];
    });

    const opening = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await positionReadReached.promise;
    const fillQueued = nextRequestForThePositionLock();
    const fill = handleOrderUpdate(stream, wallet.id, marketOrderFilledAt(PRICE_AWAY_FROM_TRIGGER));
    await fillQueued;
    positionRead.resolve();
    await Promise.all([opening, fill]);
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
  });

  const expectOneReplaceForTheWholeEntry = async (executionId: string): Promise<void> => {
    expect(protectionUpdatesScheduled).toBe(1);
    await runTheScheduledProtectionUpdates();
    await expectTheRowToNameTheOrdersOnTheExchange(executionId);
    expect([...algoSubmissions].sort()).toEqual(['STOP_MARKET', 'STOP_MARKET', 'TAKE_PROFIT_MARKET', 'TAKE_PROFIT_MARKET']);
    expect(parseFloat((await readExecution(executionId)).quantity)).toBe(parseFloat(QUANTITY));
  };

  it('places them for what has filled when the position is only partly filled as the entry opens', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    exchange.getPositionsV3.mockResolvedValue([positionFilledAt(PRICE_AWAY_FROM_TRIGGER, PARTLY_FILLED_QUANTITY)]);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));

    expectExactlyOneStopAndOneTarget(PARTLY_FILLED_QUANTITY);
    expect(protectionUpdatesScheduled).toBe(0);
    expect(parseFloat((await readExecution(executionId)).quantity)).toBe(parseFloat(PARTLY_FILLED_QUANTITY));
  });

  it.each([
    ['only the fill report', false],
    ['the account update and then the fill report', true],
  ])('resizes them once to the whole entry when %s follows a partly filled opening', async (_reports, accountUpdateFirst) => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(PRICE_AWAY_FROM_TRIGGER);
    exchange.getPositionsV3.mockResolvedValueOnce([positionFilledAt(PRICE_AWAY_FROM_TRIGGER, PARTLY_FILLED_QUANTITY)]);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    expectExactlyOneStopAndOneTarget(PARTLY_FILLED_QUANTITY);
    if (accountUpdateFirst) await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFillAt(PRICE_AWAY_FROM_TRIGGER));
    await handleOrderUpdate(stream, wallet.id, marketOrderFilledAt(PRICE_AWAY_FROM_TRIGGER));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));

    await expectOneReplaceForTheWholeEntry(executionId);
  });

  it('asks for the resize only after both are placed when the fill report lands while they are being placed for a part', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(PRICE_AWAY_FROM_TRIGGER);
    exchange.getPositionsV3.mockResolvedValueOnce([positionFilledAt(PRICE_AWAY_FROM_TRIGGER, PARTLY_FILLED_QUANTITY)]);
    const placementReached = createDeferred();
    const placementReleased = createDeferred();
    placementGate.hold = () => {
      placementReached.resolve();
      return placementReleased.promise;
    };

    const opening = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await placementReached.promise;
    const fillQueued = nextRequestForThePositionLock();
    const fill = handleOrderUpdate(stream, wallet.id, marketOrderFilledAt(PRICE_AWAY_FROM_TRIGGER));
    await fillQueued;
    placementReleased.resolve();
    await Promise.all([opening, fill]);
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));

    expect(protectionOrdersPlacedWhenAskedToResize).toEqual([2]);
    await expectOneReplaceForTheWholeEntry(executionId);
  });

  it('places them once when the triggered report is handled before the exchange shows the position', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    letTheExchangeFillTheEntryAt(PRICE_AWAY_FROM_TRIGGER);
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFillAt(PRICE_AWAY_FROM_TRIGGER));
    await handleOrderUpdate(stream, wallet.id, marketOrderFilledAt(PRICE_AWAY_FROM_TRIGGER));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
    expect(parseFloat((await readExecution(executionId)).entryPrice)).toBe(parseFloat(PRICE_AWAY_FROM_TRIGGER));
  });

  it('keeps resizing the stop and the target through the debounced update when an add is merged into the position', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(TRIGGER_PRICE);
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await expectOneStopAndOneTargetPlacedOnce(executionId);
    exchange.getPositionsV3.mockResolvedValue([positionFilledAt(TRIGGER_PRICE, QUANTITY_AFTER_ADD)]);

    await handleOrderUpdate(stream, wallet.id, marketOrderFilledAt(TRIGGER_PRICE, ADD_ORDER_ID));

    expect(protectionUpdatesScheduled).toBe(1);
    await runTheScheduledProtectionUpdates();
    const { stop, target } = expectExactlyOneStopAndOneTarget(QUANTITY_AFTER_ADD);
    expect(await readExecution(executionId)).toMatchObject({ stopLossAlgoId: stop.algoId, takeProfitAlgoId: target.algoId });
  });

  it('places them once when the triggered report is handled twice at the same time', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(TRIGGER_PRICE);
    const pool = getTestDatabase().$client;
    const runQuery = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const firstAboutToOpen = createDeferred();
    const releaseTheOpenings = createDeferred();
    const querySpy = vi.spyOn(pool, 'query');
    querySpy.mockImplementation((async (...args: unknown[]) => {
      const text = (args[0] as { text?: string }).text ?? '';
      if (text.startsWith('update "trade_executions"') && text.includes('"opened_at"')) {
        firstAboutToOpen.resolve();
        await releaseTheOpenings.promise;
      }
      return runQuery(...args);
    }) as never);

    const firstReport = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await firstAboutToOpen.promise;
    const replayQueued = nextRequestForThePositionLock();
    const replayedReport = handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await replayQueued;
    releaseTheOpenings.resolve();
    await Promise.all([firstReport, replayedReport]);
    querySpy.mockRestore();
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
  });

  it('places them for the quantity of the entry when the report is replayed for a wallet with no stream connection', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    await expectOneStopAndOneTargetPlacedOnce(executionId);
    expect(exchange.getPositionsV3).not.toHaveBeenCalled();
  });

  it('reports the stop that could not be placed and does not claim an order for it', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(TRIGGER_PRICE);
    refusedAlgoTypes.add('STOP_MARKET');

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    expect(stopsOnTheExchange()).toHaveLength(0);
    expect(targetsOnTheExchange()).toHaveLength(1);
    const execution = await readExecution(executionId);
    expect(execution).toMatchObject({ status: 'open', stopLossAlgoId: null, stopLossOrderId: null, takeProfitAlgoId: targetsOnTheExchange()[0]!.algoId });
    expect(parseFloat(execution.stopLoss ?? '0')).toBe(parseFloat(STOP_LOSS));
    expect(mockEmitRiskAlert.mock.calls).toEqual([
      [wallet.id, {
        type: 'ENTRY_PROTECTION_FAILED',
        level: 'critical',
        positionId: executionId,
        symbol: SYMBOL,
        message: 'Stop loss was not placed: [-2021] Order would immediately trigger.',
        timestamp: expect.any(Number),
      }],
    ]);
  });

  it('reports the stop that could not be placed also when the entry fills away from its trigger price', async () => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(PRICE_AWAY_FROM_TRIGGER);
    refusedAlgoTypes.add('STOP_MARKET');

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    expect(stopsOnTheExchange()).toHaveLength(0);
    expect(targetsOnTheExchange()).toHaveLength(1);
    expect(await readExecution(executionId)).toMatchObject({ status: 'open', stopLossAlgoId: null, stopLossOrderId: null });
    expect(mockEmitRiskAlert).toHaveBeenCalledTimes(1);
    expect(mockEmitRiskAlert).toHaveBeenCalledWith(wallet.id, expect.objectContaining({
      type: 'ENTRY_PROTECTION_FAILED',
      positionId: executionId,
      message: 'Stop loss was not placed: [-2021] Order would immediately trigger.',
    }));
  });

  it('places nothing for an entry that carries no stop and no target', async () => {
    const { wallet, executionId } = await placeConditionalEntry({});
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(TRIGGER_PRICE);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    expect(algoBook).toHaveLength(0);
    expect(await readExecution(executionId)).toMatchObject({ status: 'open', stopLossAlgoId: null, takeProfitAlgoId: null });
    expect(mockEmitRiskAlert).not.toHaveBeenCalled();
  });

  it.each([TRIGGER_PRICE, PRICE_AWAY_FROM_TRIGGER])('places an independent stop and target once when the fill is at %s', async (fillPrice) => {
    const { wallet, executionId } = await placeConditionalEntry({ stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT, mode: 'INDEPENDENT' });
    connect(wallet.id);
    letTheExchangeFillTheEntryAt(fillPrice);

    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('TRIGGERED'));
    await handleAlgoOrderUpdate(stream, wallet.id, algoUpdate('FINISHED'));
    await runTheScheduledProtectionUpdates();

    const { stop, target } = expectExactlyOneStopAndOneTarget();
    expect([...algoSubmissions].sort()).toEqual(['STOP_MARKET', 'TAKE_PROFIT_MARKET']);
    const storedProtectionOrders = await getTestDatabase().select({ orderId: orders.orderId }).from(orders).where(eq(orders.reduceOnly, true));
    expect(storedProtectionOrders.map((order) => order.orderId).sort()).toEqual([stop.algoId, target.algoId].sort());
    expect(await readExecution(executionId)).toMatchObject({ status: 'open', stopLoss: null, takeProfit: null });
  });
});
