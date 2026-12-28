import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTUP_CONFIG } from '../../constants';
import { orders, tradeExecutions, type NewTradeExecution, type Wallet } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => {
  interface PositionOnExchange {
    symbol: string;
    positionAmt: string;
    entryPrice: string;
    liquidationPrice?: string;
  }
  interface RestingOrder {
    orderId: string;
    symbol: string;
    executedQty: string;
  }
  interface RestingAlgoOrder {
    algoId: string;
    symbol: string;
    side: string;
    type: string;
    quantity: string;
    triggerPrice: string;
    algoStatus?: string;
  }
  interface AlgoOrderRequest {
    symbol: string;
    side: string;
    type: string;
    quantity?: string;
    triggerPrice?: string;
  }

  const LEVERAGE = 10;
  const FIRST_PROTECTION_ALGO_ID = 7_000_000_001;
  const ORDER_PLACED_BY_THE_CONDITIONAL_ONE = 912345678901;
  const NOTHING = '0';
  const UNUSED_TIMESTAMP = 0;

  let positions: PositionOnExchange[] = [];
  let restingOrders: RestingOrder[] = [];
  let restingAlgoOrders: RestingAlgoOrder[] = [];
  let protectionOrdersPlaced: RestingAlgoOrder[] = [];
  let openOrderReads = 0;
  let openOrderReadFailure: Error | null = null;
  let positionReadFailure: Error | null = null;
  let positionReadGate: Promise<void> = Promise.resolve();
  let onOpenOrdersOfTheWalletRead: () => void = () => undefined;
  let tradeReadGate: Promise<void> = Promise.resolve();
  let onTradeRead: () => void = () => undefined;

  const ofSymbol = <Row extends { symbol: string }>(rows: Row[], symbol?: string): Row[] =>
    rows.filter((row) => !symbol || row.symbol === symbol);

  const countOpenOrderReadOfOneSymbol = (symbol?: string): void => {
    if (!symbol) return;
    openOrderReads += 1;
    if (openOrderReadFailure) throw openOrderReadFailure;
  };

  const apiClient = {
    getPositionsV3: async (params?: { symbol?: string }) => {
      await positionReadGate;
      if (positionReadFailure) throw positionReadFailure;
      return ofSymbol(positions, params?.symbol).map((position) => ({
        symbol: position.symbol,
        positionSide: 'BOTH',
        positionAmt: position.positionAmt,
        entryPrice: position.entryPrice,
        breakEvenPrice: position.entryPrice,
        markPrice: position.entryPrice,
        unRealizedProfit: NOTHING,
        liquidationPrice: position.liquidationPrice ?? NOTHING,
        isolatedMargin: NOTHING,
        notional: NOTHING,
        isolatedWallet: NOTHING,
        updateTime: UNUSED_TIMESTAMP,
      }));
    },
    getFuturesSymbolConfig: async () => positions.map(({ symbol }) => ({ symbol, marginType: 'CROSSED', leverage: LEVERAGE })),
    getAccountInformationV3: async () => ({ positions: [], assets: [] }),
    getAllOpenOrders: async (params?: { symbol?: string }) => {
      countOpenOrderReadOfOneSymbol(params?.symbol);
      const ordersRead = ofSymbol(restingOrders, params?.symbol);
      if (!params?.symbol) onOpenOrdersOfTheWalletRead();
      return ordersRead.map((order) => ({
        orderId: Number(order.orderId),
        symbol: order.symbol,
        status: parseFloat(order.executedQty) > 0 ? 'PARTIALLY_FILLED' : 'NEW',
        clientOrderId: `resting-${order.orderId}`,
        price: NOTHING,
        avgPrice: NOTHING,
        origQty: NOTHING,
        executedQty: order.executedQty,
        cumQuote: NOTHING,
        timeInForce: 'GTC',
        type: 'LIMIT',
        reduceOnly: false,
        closePosition: false,
        side: 'BUY',
        positionSide: 'BOTH',
        stopPrice: NOTHING,
        workingType: 'CONTRACT_PRICE',
        priceProtect: false,
        origType: 'LIMIT',
        time: UNUSED_TIMESTAMP,
        updateTime: UNUSED_TIMESTAMP,
      }));
    },
    getOpenAlgoOrders: async (params?: { symbol?: string }) => {
      countOpenOrderReadOfOneSymbol(params?.symbol);
      return ofSymbol(restingAlgoOrders, params?.symbol).map((order) => ({
        algoId: Number(order.algoId),
        clientAlgoId: `resting-${order.algoId}`,
        symbol: order.symbol,
        side: order.side,
        positionSide: 'BOTH',
        orderType: order.type,
        quantity: order.quantity,
        triggerPrice: order.triggerPrice,
        algoStatus: order.algoStatus ?? 'NEW',
        reduceOnly: false,
        closePosition: false,
        createTime: UNUSED_TIMESTAMP,
        updateTime: UNUSED_TIMESTAMP,
      }));
    },
    getOrder: async ({ symbol, orderId }: { symbol: string; orderId: number }) => ({
      orderId,
      symbol,
      status: 'FILLED',
      avgPrice: positions[0]?.entryPrice ?? NOTHING,
      executedQty: positions[0]?.positionAmt ?? NOTHING,
    }),
    getAlgoOrder: async ({ algoId }: { algoId: number }) => ({
      algoId,
      clientAlgoId: `finished-${algoId}`,
      algoType: 'CONDITIONAL',
      orderType: 'STOP_MARKET',
      symbol: positions[0]?.symbol,
      side: 'BUY',
      positionSide: 'BOTH',
      timeInForce: 'GTC',
      quantity: positions[0]?.positionAmt ?? NOTHING,
      algoStatus: 'FINISHED',
      triggerPrice: positions[0]?.entryPrice ?? NOTHING,
      price: NOTHING,
      workingType: 'MARK_PRICE',
      closePosition: false,
      priceProtect: true,
      reduceOnly: false,
      actualOrderId: String(ORDER_PLACED_BY_THE_CONDITIONAL_ONE),
      actualPrice: positions[0]?.entryPrice ?? NOTHING,
    }),
    getAccountTrades: async () => {
      onTradeRead();
      await tradeReadGate;
      return [];
    },
  };

  const protectionClient = {
    submitAlgoOrder: async (request: AlgoOrderRequest) => {
      const order: RestingAlgoOrder = {
        algoId: String(FIRST_PROTECTION_ALGO_ID + protectionOrdersPlaced.length),
        symbol: request.symbol,
        side: request.side,
        type: request.type,
        quantity: request.quantity ?? NOTHING,
        triggerPrice: request.triggerPrice ?? NOTHING,
      };
      protectionOrdersPlaced = [...protectionOrdersPlaced, order];
      restingAlgoOrders = [...restingAlgoOrders, order];
      return { ...order, createTime: UNUSED_TIMESTAMP, updateTime: UNUSED_TIMESTAMP };
    },
    getOpenAlgoOrders: async (symbol?: string) => ofSymbol(restingAlgoOrders, symbol),
    cancelAlgoOrder: async (algoId: string) => {
      restingAlgoOrders = restingAlgoOrders.filter((order) => order.algoId !== algoId);
    },
  };

  return {
    apiClient,
    protectionClient,
    leverage: LEVERAGE,
    restOrder: (order: RestingOrder): void => {
      restingOrders = [...restingOrders, order];
    },
    restAlgoOrder: (order: RestingAlgoOrder): void => {
      restingAlgoOrders = [...restingAlgoOrders, order];
    },
    fillPartOf: (orderId: string, executedQty: string): void => {
      restingOrders = restingOrders.map((order) => (order.orderId === orderId ? { ...order, executedQty } : order));
    },
    startTriggering: (algoId: string): void => {
      restingAlgoOrders = restingAlgoOrders.map((order) => (order.algoId === algoId ? { ...order, algoStatus: 'TRIGGERING' } : order));
    },
    takeOffTheBook: (orderId: string): void => {
      restingOrders = restingOrders.filter((order) => order.orderId !== orderId);
      restingAlgoOrders = restingAlgoOrders.filter((order) => order.algoId !== orderId);
    },
    holdPosition: (position: PositionOnExchange): void => {
      positions = [position];
    },
    goFlat: (): void => {
      positions = [];
    },
    failOpenOrderReads: (error: Error): void => {
      openOrderReadFailure = error;
    },
    failPositionReads: (error: Error | null): void => {
      positionReadFailure = error;
    },
    answerPositionsOnlyAfterOpenOrdersAre: (readAndThen: () => void): void => {
      positionReadGate = new Promise((resolve) => {
        onOpenOrdersOfTheWalletRead = () => {
          readAndThen();
          resolve();
        };
      });
    },
    holdTradeReads: (gate: Promise<void>, whenReached: () => void): void => {
      tradeReadGate = gate;
      onTradeRead = whenReached;
    },
    openOrderReads: (): number => openOrderReads,
    protectionOrdersPlaced: (): RestingAlgoOrder[] => protectionOrdersPlaced,
    reset: (): void => {
      positions = [];
      restingOrders = [];
      restingAlgoOrders = [];
      protectionOrdersPlaced = [];
      openOrderReads = 0;
      openOrderReadFailure = null;
      positionReadFailure = null;
      positionReadGate = Promise.resolve();
      onOpenOrdersOfTheWalletRead = () => undefined;
      tradeReadGate = Promise.resolve();
      onTradeRead = () => undefined;
    },
  };
});

const rendererSocket = vi.hoisted(() => ({
  emitPositionUpdate: vi.fn(),
  emitOrderUpdate: vi.fn(),
  emitOrderCancelled: vi.fn(),
  emitWalletUpdate: vi.fn(),
  emitRiskAlert: vi.fn(),
  emitTradeNotification: vi.fn(),
  emitPositionClosed: vi.fn(),
}));

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() }));

vi.mock('../../services/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-futures-client')>()),
  createBinanceFuturesClient: () => exchange.apiClient,
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.protectionClient,
}));

vi.mock('../../services/min-notional-filter', () => ({
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([['BTCUSDT', { tickSize: 0.1, stepSize: 0.001 }]]),
  }),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

vi.mock('../../services/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/logger')>()),
  logger: log,
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { OrderSyncService } from '../../services/order-sync';
import { PositionSyncService } from '../../services/position-sync';
import { MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY, PendingEntryWaits, type WalletSync } from '../../services/position-sync-pending-entries';
import { runStartupAudit } from '../../services/startup-audit';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const ANOTHER_SYMBOL = 'ETHUSDT';
const ENTRY_PRICE = '49000';
const QUANTITY = '0.003';
const FIRST_PART = '0.001';
const REMAINDER = '0.002';
const STOP_LOSS = '48000';
const TAKE_PROFIT = '51000';
const LIQUIDATION_PRICE = '41000';
const LIMIT_ORDER_ID = '912345670001';
const SECOND_LIMIT_ORDER_ID = '912345670002';
const REPLACED_LIMIT_ORDER_ID = '912345670003';
const CONDITIONAL_ORDER_ID = '4000001122334455';
const EVENT_TIME = 1_782_000_000_000;
const CYCLES_AT_BOOT_BEFORE_THE_FIRST_ORDER_SYNC = 3;
const CYCLES_WAITED = 6;
const SECOND = 1000;
const FILLED_BEFORE_BOOT = 0;
const FILLED_BETWEEN_ORDER_SYNC_AND_AUDIT = 75 * SECOND;
const WAIT_LOGGED = 'explained by a pending entry';
const WAIT_GIVEN_UP = 'Pending entry was not opened in time';

const ENTRY_ORDER = {
  LIMIT: { orderId: LIMIT_ORDER_ID, orderType: 'LIMIT' },
  conditional: { orderId: CONDITIONAL_ORDER_ID, orderType: 'STOP_MARKET' },
} as const;

type EntryKind = keyof typeof ENTRY_ORDER;

const ENTRY_KINDS: EntryKind[] = ['LIMIT', 'conditional'];

interface PendingEntryOptions {
  kind?: EntryKind;
  orderId?: string;
  execution?: Partial<NewTradeExecution>;
}

const createDeferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

const createLiveFuturesWallet = async (): Promise<Wallet> => {
  const { user } = await createAuthenticatedUser();
  return createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'live-key',
    apiSecret: 'live-secret',
  });
};

const restOnTheExchange = (kind: EntryKind, orderId: string, symbol: string): void => {
  if (kind === 'LIMIT') {
    exchange.restOrder({ orderId, symbol, executedQty: '0' });
    return;
  }
  exchange.restAlgoOrder({ algoId: orderId, symbol, side: 'BUY', type: 'STOP_MARKET', quantity: QUANTITY, triggerPrice: ENTRY_PRICE });
};

const placePendingEntry = async (wallet: Wallet, options: PendingEntryOptions = {}): Promise<string> => {
  const kind = options.kind ?? 'LIMIT';
  const orderId = options.orderId ?? ENTRY_ORDER[kind].orderId;
  const symbol = options.execution?.symbol ?? SYMBOL;
  const database = getTestDatabase();
  await database.insert(orders).values({
    orderId,
    userId: wallet.userId,
    walletId: wallet.id,
    symbol,
    side: 'BUY',
    type: ENTRY_ORDER[kind].orderType,
    price: ENTRY_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
    marketType: 'FUTURES',
    time: EVENT_TIME,
    updateTime: EVENT_TIME,
    stopLossIntent: STOP_LOSS,
    takeProfitIntent: TAKE_PROFIT,
    protectionMode: 'OCO',
  });
  const executionId = generateEntityId();
  await database.insert(tradeExecutions).values({
    id: executionId,
    userId: wallet.userId,
    walletId: wallet.id,
    symbol,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    limitEntryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    entryOrderId: orderId,
    entryOrderType: ENTRY_ORDER[kind].orderType,
    status: 'pending',
    stopLoss: STOP_LOSS,
    takeProfit: TAKE_PROFIT,
    openedAt: new Date(EVENT_TIME),
    marketType: 'FUTURES',
    leverage: exchange.leverage,
    ...options.execution,
  });
  restOnTheExchange(kind, orderId, symbol);
  return executionId;
};

const positionAppearsOnTheExchange = (positionAmt: string = QUANTITY): void => {
  exchange.holdPosition({ symbol: SYMBOL, positionAmt, entryPrice: ENTRY_PRICE, liquidationPrice: LIQUIDATION_PRICE });
};

const entryFillsOnTheExchange = (orderId: string): void => {
  exchange.takeOffTheBook(orderId);
  positionAppearsOnTheExchange();
};

const readExecutions = async (walletId: string) =>
  (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId))).map((row) => ({
    id: row.id,
    status: row.status,
    quantity: parseFloat(row.quantity),
    entryOrderType: row.entryOrderType,
  }));

const readOpenExecutions = async (walletId: string) => (await readExecutions(walletId)).filter((row) => row.status === 'open');

const protectionOnTheExchange = () =>
  exchange.protectionOrdersPlaced().map((order) => ({
    type: order.type,
    side: order.side,
    quantity: parseFloat(order.quantity),
    triggerPrice: parseFloat(order.triggerPrice),
  }));

const logsAbout = (level: 'info' | 'warn', message: string) =>
  log[level].mock.calls.filter(([, text]) => typeof text === 'string' && text.includes(message));

const unknownPositionAlerts = () =>
  rendererSocket.emitRiskAlert.mock.calls.filter(([, alert]) => alert.type === 'UNKNOWN_POSITION');

const runCycles = async (positionSync: PositionSyncService, wallet: Wallet, cycles: number): Promise<void> => {
  for (let cycle = 0; cycle < cycles; cycle += 1) await positionSync.syncWallet(wallet);
};

const askWhetherThePositionIsExplained = (waits: PendingEntryWaits, sync: WalletSync): Promise<boolean> =>
  waits.explains({
    walletId: sync.walletId,
    cycle: waits.numberCycle(sync),
    client: exchange.apiClient as unknown as USDMClient,
    symbol: SYMBOL,
    side: 'LONG',
  });

const auditWallet = async (wallet: Wallet): Promise<void> => {
  const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions', 'pending', 'protection'] });
  expect(summary?.errors).toEqual([]);
};

const bootUntilTheAudit = async (positionSync: PositionSyncService, wallet: Wallet, fill: { at: number; happens: () => void }): Promise<void> => {
  const { POSITION_SYNC_INTERVAL_MS, ORDER_SYNC_DELAY_MS, AUDIT_DELAY_MS } = STARTUP_CONFIG;
  const syncPositions = async (): Promise<void> => {
    await positionSync.syncWallet(wallet);
  };
  const syncOrders = async (): Promise<void> => {
    await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
  };
  const steps = [
    { at: fill.at, run: async () => fill.happens() },
    { at: 0, run: syncPositions },
    { at: POSITION_SYNC_INTERVAL_MS, run: syncPositions },
    { at: POSITION_SYNC_INTERVAL_MS * 2, run: syncPositions },
    { at: ORDER_SYNC_DELAY_MS, run: syncOrders },
    { at: POSITION_SYNC_INTERVAL_MS * 3, run: syncPositions },
    { at: AUDIT_DELAY_MS, run: () => auditWallet(wallet) },
  ].sort((first, second) => first.at - second.at);
  for (const step of steps) await step.run();
};

const expectNothingAdoptedNorSent = async (wallet: Wallet, pendingExecutionId: string): Promise<void> => {
  expect(await readExecutions(wallet.id)).toEqual([
    { id: pendingExecutionId, status: 'pending', quantity: parseFloat(QUANTITY), entryOrderType: expect.any(String) },
  ]);
  expect(unknownPositionAlerts()).toEqual([]);
  expect(protectionOnTheExchange()).toEqual([]);
};

const expectAdoptedAsUnknown = async (wallet: Wallet): Promise<void> => {
  expect(await readOpenExecutions(wallet.id)).toEqual([
    { id: expect.any(String), status: 'open', quantity: parseFloat(QUANTITY), entryOrderType: 'MARKET' },
  ]);
  expect(unknownPositionAlerts()).toHaveLength(1);
};

const limitEntryFilled = (): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'limit-entry',
    S: 'BUY',
    o: 'LIMIT',
    f: 'GTC',
    q: QUANTITY,
    p: ENTRY_PRICE,
    ap: ENTRY_PRICE,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: Number(LIMIT_ORDER_ID),
    l: QUANTITY,
    z: QUANTITY,
    L: ENTRY_PRICE,
    n: '0.0294',
    N: 'USDT',
    T: EVENT_TIME,
    t: 1,
    rp: '0',
    ps: 'BOTH',
  },
});

const STOP_LOSS_AND_TAKE_PROFIT_OF_THE_ENTRY = [
  { type: 'STOP_MARKET', side: 'SELL', quantity: parseFloat(QUANTITY), triggerPrice: parseFloat(STOP_LOSS) },
  { type: 'TAKE_PROFIT_MARKET', side: 'SELL', quantity: parseFloat(QUANTITY), triggerPrice: parseFloat(TAKE_PROFIT) },
];

describe('Position on the exchange that a pending entry of the app explains', () => {
  let positionSync: PositionSyncService;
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
    exchange.reset();
    positionSync = new PositionSyncService();
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(() => {
    stream.stop();
  });

  const connectTheStream = (walletId: string): void => {
    stream.connections.set(walletId, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: exchange.apiClient as unknown as USDMClient,
    });
  };

  const expectThePendingEntryOpenedWithItsProtection = async (wallet: Wallet, pendingExecutionId: string): Promise<void> => {
    expect(await readExecutions(wallet.id)).toEqual([
      { id: pendingExecutionId, status: 'open', quantity: parseFloat(QUANTITY), entryOrderType: 'LIMIT' },
    ]);
    expect(protectionOnTheExchange()).toEqual(STOP_LOSS_AND_TAKE_PROFIT_OF_THE_ENTRY);
    expect(unknownPositionAlerts()).toEqual([]);
  };

  describe('the entry order filled and nobody opened the entry yet', () => {
    it.each(ENTRY_KINDS)('adopts nothing and sends nothing when a %s entry filled while the stream was down', async (kind) => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet, { kind });
      entryFillsOnTheExchange(ENTRY_ORDER[kind].orderId);

      const result = await positionSync.syncWallet(wallet);

      expect(result.errors).toEqual([]);
      expect(result.changes.unknownPositions).toEqual([]);
      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });

    it('lets the fill that arrives after the sync open the pending entry with its stop loss and take profit', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      await positionSync.syncWallet(wallet);
      connectTheStream(wallet.id);
      await handleOrderUpdate(stream, wallet.id, limitEntryFilled());

      await expectThePendingEntryOpenedWithItsProtection(wallet, pendingExecutionId);
    });

    it('adopts nothing while the fill handler of the entry is still reading the exchange', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);
      connectTheStream(wallet.id);
      const handlerReachedTheExchange = createDeferred();
      const tradesAnswered = createDeferred();
      exchange.holdTradeReads(tradesAnswered.promise, handlerReachedTheExchange.resolve);

      const fillHandled = handleOrderUpdate(stream, wallet.id, limitEntryFilled());
      await handlerReachedTheExchange.promise;
      const result = await positionSync.syncWallet(wallet);
      tradesAnswered.resolve();
      await fillHandled;

      expect(result.changes.unknownPositions).toEqual([]);
      await expectThePendingEntryOpenedWithItsProtection(wallet, pendingExecutionId);
    });

    it('adopts nothing while the entry fills in parts over more than one cycle', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      exchange.fillPartOf(LIMIT_ORDER_ID, FIRST_PART);
      positionAppearsOnTheExchange(FIRST_PART);

      await runCycles(positionSync, wallet, 2);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });

    it('adopts nothing while the order of a conditional entry is triggering', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet, { kind: 'conditional' });
      exchange.startTriggering(CONDITIONAL_ORDER_ID);
      positionAppearsOnTheExchange();

      await positionSync.syncWallet(wallet);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });

    it('adopts nothing when one of several pending entries on the symbol has filled', async () => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet);
      await placePendingEntry(wallet, { orderId: SECOND_LIMIT_ORDER_ID });
      entryFillsOnTheExchange(SECOND_LIMIT_ORDER_ID);

      await positionSync.syncWallet(wallet);

      expect(await readOpenExecutions(wallet.id)).toEqual([]);
      expect(unknownPositionAlerts()).toEqual([]);
    });

    it('adopts nothing when the open orders of the symbol cannot be read', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      positionAppearsOnTheExchange();
      exchange.failOpenOrderReads(new Error('exchange unavailable'));

      const result = await positionSync.syncWallet(wallet);

      expect(result.errors).toEqual([]);
      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });
  });

  describe('an open row at the executed quantity plus a pending remainder of the same order', () => {
    it('adopts nothing, corrects nothing and leaves both rows as they are between two parts', async () => {
      const wallet = await createLiveFuturesWallet();
      const remainderId = await placePendingEntry(wallet, { execution: { quantity: REMAINDER } });
      const openRowId = generateEntityId();
      await getTestDatabase().insert(tradeExecutions).values({
        id: openRowId,
        userId: wallet.userId,
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'LONG',
        entryPrice: ENTRY_PRICE,
        quantity: FIRST_PART,
        entryOrderId: LIMIT_ORDER_ID,
        entryOrderType: 'LIMIT',
        status: 'open',
        openedAt: new Date(EVENT_TIME),
        marketType: 'FUTURES',
        leverage: exchange.leverage,
        liquidationPrice: LIQUIDATION_PRICE,
      });
      exchange.fillPartOf(LIMIT_ORDER_ID, FIRST_PART);
      positionAppearsOnTheExchange(FIRST_PART);

      const result = await positionSync.syncWallet(wallet);

      expect(result.errors).toEqual([]);
      expect(result.changes).toMatchObject({ orphanedPositions: [], unknownPositions: [], updatedPositions: [] });
      expect((await readExecutions(wallet.id)).sort((first, second) => first.quantity - second.quantity)).toEqual([
        { id: openRowId, status: 'open', quantity: parseFloat(FIRST_PART), entryOrderType: 'LIMIT' },
        { id: remainderId, status: 'pending', quantity: parseFloat(REMAINDER), entryOrderType: 'LIMIT' },
      ]);
      expect(rendererSocket.emitPositionUpdate).not.toHaveBeenCalled();
      expect(unknownPositionAlerts()).toEqual([]);
      expect(exchange.openOrderReads()).toBe(0);
    });
  });

  describe('the position is not the pending entry of the app', () => {
    it.each(ENTRY_KINDS)('adopts as today a position on the symbol of a %s entry whose order still rests unfilled', async (kind) => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet, { kind });
      positionAppearsOnTheExchange();

      const result = await positionSync.syncWallet(wallet);

      expect(result.changes.unknownPositions).toEqual([SYMBOL]);
      await expectAdoptedAsUnknown(wallet);
      expect(logsAbout('info', WAIT_LOGGED)).toEqual([]);
    });

    it.each<[string, Partial<NewTradeExecution>]>([
      ['on the other side', { side: 'SHORT' }],
      ['on another symbol', { symbol: ANOTHER_SYMBOL }],
      ['already cancelled', { status: 'cancelled' }],
      ['of the spot market', { marketType: 'SPOT' }],
    ])('adopts as today when the only entry whose order is gone is %s', async (_difference, execution) => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet, { execution });
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      await positionSync.syncWallet(wallet);

      await expectAdoptedAsUnknown(wallet);
    });

    it('adopts as today when the only entry whose order is gone belongs to another wallet', async () => {
      const wallet = await createLiveFuturesWallet();
      const anotherWallet = await createLiveFuturesWallet();
      await placePendingEntry(anotherWallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      await positionSync.syncWallet(wallet);

      await expectAdoptedAsUnknown(wallet);
    });

    it('adopts as today, without reading the open orders, when the wallet has no pending entry', async () => {
      const wallet = await createLiveFuturesWallet();
      positionAppearsOnTheExchange();

      await positionSync.syncWallet(wallet);

      await expectAdoptedAsUnknown(wallet);
      expect(exchange.openOrderReads()).toBe(0);
    });
  });

  describe('how long the sync waits for the entry to be opened', () => {
    it('reads the regular and the conditional open orders of the symbol once each per cycle while it waits', async () => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      await runCycles(positionSync, wallet, 3);

      expect(exchange.openOrderReads()).toBe(3 * 2);
    });

    it('logs the wait once per pending entry, not every cycle', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      await runCycles(positionSync, wallet, 3);

      const waitLogs = logsAbout('info', WAIT_LOGGED);
      expect(waitLogs).toHaveLength(1);
      expect(waitLogs[0]?.[0]).toMatchObject({ walletId: wallet.id, symbol: SYMBOL, executionId: pendingExecutionId, entryOrderId: LIMIT_ORDER_ID });
    });

    it('waits 6 cycles, twice the 3 that position sync runs at boot before the first order sync (0, 30 and 60 s), then adopts as today and warns once', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      expect(STARTUP_CONFIG.ORDER_SYNC_DELAY_MS / STARTUP_CONFIG.POSITION_SYNC_INTERVAL_MS + 1).toBe(CYCLES_AT_BOOT_BEFORE_THE_FIRST_ORDER_SYNC);
      expect(MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY).toBe(CYCLES_AT_BOOT_BEFORE_THE_FIRST_ORDER_SYNC * 2);
      expect(MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY).toBe(CYCLES_WAITED);

      await runCycles(positionSync, wallet, CYCLES_WAITED);
      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
      expect(logsAbout('warn', WAIT_GIVEN_UP)).toEqual([]);

      await runCycles(positionSync, wallet, 1);
      await expectAdoptedAsUnknown(wallet);

      await runCycles(positionSync, wallet, 2);
      const givenUp = logsAbout('warn', WAIT_GIVEN_UP);
      expect(givenUp).toHaveLength(1);
      expect(givenUp[0]?.[0]).toMatchObject({
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'LONG',
        executionId: pendingExecutionId,
        entryOrderId: LIMIT_ORDER_ID,
      });
      expect(await readOpenExecutions(wallet.id)).toHaveLength(1);
    });

    it('warns once even when nothing adopts the position afterwards', async () => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);
      const waits = new PendingEntryWaits();
      const answers: boolean[] = [];

      for (let cycle = 0; cycle < CYCLES_WAITED + 3; cycle += 1) {
        const sync = waits.startSync(wallet.id);
        answers.push(await askWhetherThePositionIsExplained(waits, sync));
        waits.endSync(sync);
      }

      expect(answers).toEqual([true, true, true, true, true, true, false, false, false]);
      expect(logsAbout('warn', WAIT_GIVEN_UP)).toHaveLength(1);
    });

    it('counts a cycle in which the open orders could not be read', async () => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet);
      positionAppearsOnTheExchange();
      exchange.failOpenOrderReads(new Error('exchange unavailable'));

      await runCycles(positionSync, wallet, CYCLES_WAITED);
      expect(await readOpenExecutions(wallet.id)).toEqual([]);

      await runCycles(positionSync, wallet, 1);
      await expectAdoptedAsUnknown(wallet);
    });

    it('counts the cycles again when the order of the entry changes', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);
      await runCycles(positionSync, wallet, CYCLES_WAITED);

      await getTestDatabase().insert(orders).values({
        orderId: REPLACED_LIMIT_ORDER_ID,
        userId: wallet.userId,
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'BUY',
        type: 'LIMIT',
        status: 'NEW',
      });
      await getTestDatabase()
        .update(tradeExecutions)
        .set({ entryOrderId: REPLACED_LIMIT_ORDER_ID })
        .where(eq(tradeExecutions.id, pendingExecutionId));
      await runCycles(positionSync, wallet, CYCLES_WAITED);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
      await runCycles(positionSync, wallet, 1);
      await expectAdoptedAsUnknown(wallet);
    });

    it('counts the cycles again when the position was gone from the exchange for a cycle', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);
      await runCycles(positionSync, wallet, CYCLES_WAITED);

      exchange.goFlat();
      await runCycles(positionSync, wallet, 1);
      positionAppearsOnTheExchange();
      await runCycles(positionSync, wallet, CYCLES_WAITED);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
      await runCycles(positionSync, wallet, 1);
      await expectAdoptedAsUnknown(wallet);
    });

    it('neither counts nor forgets a cycle in which the positions could not be read', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);
      await runCycles(positionSync, wallet, CYCLES_WAITED - 1);

      exchange.failPositionReads(new Error('exchange unavailable'));
      await runCycles(positionSync, wallet, 2);
      exchange.failPositionReads(null);
      await runCycles(positionSync, wallet, 1);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
      await runCycles(positionSync, wallet, 1);
      await expectAdoptedAsUnknown(wallet);
    });

    it('counts one cycle for the interval tick and the reconnect sync of the same wallet that overlap', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      for (let cycle = 0; cycle < CYCLES_WAITED; cycle += 1) {
        await Promise.all([positionSync.syncWallet(wallet), positionSync.syncWallet(wallet)]);
      }

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
      await runCycles(positionSync, wallet, 1);
      await expectAdoptedAsUnknown(wallet);
    });

    it('counts one cycle when the reconnect sync starts after the tick has already counted but is still running', async () => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);
      const waits = new PendingEntryWaits();
      const answers: boolean[] = [];

      for (let cycle = 0; cycle < CYCLES_WAITED + 1; cycle += 1) {
        const tick = waits.startSync(wallet.id);
        answers.push(await askWhetherThePositionIsExplained(waits, tick));
        const reconnect = waits.startSync(wallet.id);
        answers.push(await askWhetherThePositionIsExplained(waits, reconnect));
        waits.endSync(tick);
        waits.endSync(reconnect);
      }

      expect(answers).toEqual([...Array<boolean>(CYCLES_WAITED * 2).fill(true), false, false]);
      expect(logsAbout('info', WAIT_LOGGED)).toHaveLength(1);
      expect(logsAbout('warn', WAIT_GIVEN_UP)).toHaveLength(1);
    });

    it('keeps counting the following syncs when one sync of the wallet never ends', async () => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);
      const waits = new PendingEntryWaits();
      const answers: boolean[] = [];

      const stuckSync = waits.startSync(wallet.id);
      answers.push(await askWhetherThePositionIsExplained(waits, stuckSync));
      for (let cycle = 0; cycle < CYCLES_WAITED + 1; cycle += 1) {
        const sync = waits.startSync(wallet.id);
        answers.push(await askWhetherThePositionIsExplained(waits, sync));
        waits.endSync(sync);
      }

      expect(answers).toEqual([true, true, true, true, true, true, true, false]);
    });

    it('does not count a sync of another wallet', async () => {
      const wallet = await createLiveFuturesWallet();
      const anotherWallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      for (let cycle = 0; cycle < CYCLES_WAITED; cycle += 1) {
        await Promise.all([positionSync.syncWallet(wallet), positionSync.syncWallet(anotherWallet)]);
      }

      expect((await readExecutions(wallet.id)).map(({ id, status }) => ({ id, status }))).toEqual([{ id: pendingExecutionId, status: 'pending' }]);
      await runCycles(positionSync, wallet, 1);
      expect(await readOpenExecutions(wallet.id)).toHaveLength(1);
    });
  });

  describe('the startup audit', () => {
    it.each(ENTRY_KINDS)('adopts nothing when the order of a pending %s entry is no longer open', async (kind) => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet, { kind });
      entryFillsOnTheExchange(ENTRY_ORDER[kind].orderId);

      await auditWallet(wallet);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });

    it('adopts nothing while the entry is partly filled', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      exchange.fillPartOf(LIMIT_ORDER_ID, FIRST_PART);
      positionAppearsOnTheExchange(FIRST_PART);

      await auditWallet(wallet);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });

    it('adopts nothing when the entry fills between its reading of the open orders and its reading of the positions', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      exchange.answerPositionsOnlyAfterOpenOrdersAre(() => entryFillsOnTheExchange(LIMIT_ORDER_ID));

      await auditWallet(wallet);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });

    it('adopts nothing when the open orders of the symbol cannot be read', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet);
      positionAppearsOnTheExchange();
      exchange.failOpenOrderReads(new Error('exchange unavailable'));

      await auditWallet(wallet);

      await expectNothingAdoptedNorSent(wallet, pendingExecutionId);
    });

    it.each<[string, PendingEntryOptions]>([
      ['still rests unfilled', {}],
      ['is a conditional one that still rests unfilled', { kind: 'conditional' }],
    ])('adopts as today a position on the symbol of an entry whose order %s', async (_state, options) => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet, options);
      positionAppearsOnTheExchange();

      await auditWallet(wallet);

      expect(await readOpenExecutions(wallet.id)).toHaveLength(1);
    });

    it.each<[string, Partial<NewTradeExecution>]>([
      ['on the other side', { side: 'SHORT' }],
      ['on another symbol', { symbol: ANOTHER_SYMBOL }],
    ])('adopts as today when the only entry whose order is gone is %s', async (_difference, execution) => {
      const wallet = await createLiveFuturesWallet();
      await placePendingEntry(wallet, { execution });
      entryFillsOnTheExchange(LIMIT_ORDER_ID);

      await auditWallet(wallet);

      expect(await readOpenExecutions(wallet.id)).toHaveLength(1);
    });

    it('adopts as today, without reading the open orders of the symbol, when the wallet has no pending entry', async () => {
      const wallet = await createLiveFuturesWallet();
      positionAppearsOnTheExchange();

      await auditWallet(wallet);

      expect(await readOpenExecutions(wallet.id)).toHaveLength(1);
      expect(exchange.openOrderReads()).toBe(0);
    });
  });

  describe('boot: position sync at 0, 30 and 60 s, order sync first at 60 s, position sync and the audit at 90 s', () => {
    it.each<[EntryKind, string, number]>([
      ['LIMIT', 'while the app was closed', FILLED_BEFORE_BOOT],
      ['conditional', 'while the app was closed', FILLED_BEFORE_BOOT],
      ['LIMIT', 'between order sync and the audit', FILLED_BETWEEN_ORDER_SYNC_AND_AUDIT],
      ['conditional', 'between order sync and the audit', FILLED_BETWEEN_ORDER_SYNC_AND_AUDIT],
    ])('keeps the pending %s entry as the only execution when it filled %s', async (kind, _moment, at) => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet, { kind });

      await bootUntilTheAudit(positionSync, wallet, { at, happens: () => entryFillsOnTheExchange(ENTRY_ORDER[kind].orderId) });

      expect((await readExecutions(wallet.id)).map(({ id }) => id)).toEqual([pendingExecutionId]);
      expect(unknownPositionAlerts()).toEqual([]);
    });

    it('leaves a conditional entry that filled while the app was closed open, by order sync', async () => {
      const wallet = await createLiveFuturesWallet();
      const pendingExecutionId = await placePendingEntry(wallet, { kind: 'conditional' });

      await bootUntilTheAudit(positionSync, wallet, { at: FILLED_BEFORE_BOOT, happens: () => entryFillsOnTheExchange(CONDITIONAL_ORDER_ID) });

      expect(await readOpenExecutions(wallet.id)).toEqual([
        { id: pendingExecutionId, status: 'open', quantity: parseFloat(QUANTITY), entryOrderType: 'STOP_MARKET' },
      ]);
    });
  });
});
