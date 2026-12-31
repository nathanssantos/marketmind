import { USDMClient, type WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import type { FuturesAccountUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const mockEmitTradeNotification = vi.fn();

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', async (importOriginal) => {
  const ignoreEmission = (): void => {};
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitTradeNotification') return mockEmitTradeNotification;
      return typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService, type BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { openPendingEntryOfFilledOrder } from '../../services/order-sync/order-sync-missed-entry-fills';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY } from '../../services/position-sync/position-sync-pending-entries';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import * as entryPlacement from '../../services/user-stream/entry-placement';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import { handlePendingFill } from '../../services/user-stream/handle-pending-fill';

const SYMBOL = 'BTCUSDT';
const LIMIT_PRICE = 49_800;
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 52_000;
const ORDER_QUANTITY = 0.01;
const FIRST_PART = 0.003;
const SECOND_PART = 0.002;
const LAST_PART = 0.005;
const LONG_AGO = 0;
const HELD_QUANTITY = 0.02;
const HELD_ENTRY_FEE = 0.2;
const PRICE_AFTER_THE_MOVE = 49_700;
const PREVIOUS_EXECUTION_ID = 'execution-closed-before';
const PLACEMENTS_OF_ONE_PAIR = 2;

type OrderEnd = 'CANCELED' | 'EXPIRED';
type OrderEndWithNoFill = OrderEnd | 'REJECTED';

const stopAndTargetFor = (quantity: number) => [
  ['STOP_MARKET', STOP_LOSS, quantity],
  ['TAKE_PROFIT_MARKET', TAKE_PROFIT, quantity],
];

const feeOf = (quantity: number): number => quantity * fakeFuturesAccount.COMMISSION_PER_UNIT;

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

describe('a LIMIT order of a live futures wallet that fills in parts', () => {
  let stream: BinanceFuturesUserStreamService;
  let wallet: Wallet;
  let caller: ReturnType<typeof createAuthenticatedCaller>;
  let resizeAsked: string | null;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    mockEmitTradeNotification.mockClear();
    resizeAsked = null;
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey: encryptApiKey('live-api-key'),
      apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    stream = binanceFuturesUserStreamService;
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId) => {
      resizeAsked = executionId;
    });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: new USDMClient(),
    });
  });

  afterEach(() => {
    stream.stop();
    vi.restoreAllMocks();
  });

  const placeLimitOrder = async (protection: { stopLoss?: string; takeProfit?: string; protectionMode?: 'OCO' | 'INDEPENDENT' } = {}): Promise<string> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'LIMIT', quantity: String(ORDER_QUANTITY),
      price: String(LIMIT_PRICE), referencePrice: fakeFuturesAccount.MARK_PRICE, ...protection,
    });
    return fakeFuturesAccount.lastOrderId();
  };

  const placeProtectedLimitOrder = (protectionMode: 'OCO' | 'INDEPENDENT' = 'OCO'): Promise<string> =>
    placeLimitOrder({ stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT), protectionMode });

  const holdProtectedPosition = async (): Promise<string> => {
    const account = new fakeFuturesAccount.Client();
    const quantity = String(HELD_QUANTITY);
    const protection = { symbol: SYMBOL, side: 'SELL' as const, quantity, reduceOnly: 'true' };
    const stop = await account.submitNewAlgoOrder({ ...protection, type: 'STOP_MARKET', triggerPrice: String(STOP_LOSS) });
    const target = await account.submitNewAlgoOrder({ ...protection, type: 'TAKE_PROFIT_MARKET', triggerPrice: String(TAKE_PROFIT) });
    fakeFuturesAccount.hold(HELD_QUANTITY, fakeFuturesAccount.MARK_PRICE);

    const executionId = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id: executionId,
      userId: wallet.userId,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: String(fakeFuturesAccount.MARK_PRICE),
      quantity,
      openedAt: new Date(),
      status: 'open',
      entryOrderType: 'MARKET',
      marketType: 'FUTURES',
      leverage: 10,
      entryFee: String(HELD_ENTRY_FEE),
      commissionAsset: 'USDT',
      stopLoss: String(STOP_LOSS),
      takeProfit: String(TAKE_PROFIT),
      stopLossAlgoId: String(stop.algoId),
      stopLossIsAlgo: true,
      takeProfitAlgoId: String(target.algoId),
      takeProfitIsAlgo: true,
    });
    return executionId;
  };

  const report = (event: FuturesOrderUpdate): Promise<void> => handleOrderUpdate(stream, wallet.id, event);

  const reportFill = (orderId: string, quantity: number): Promise<void> =>
    report(fakeFuturesAccount.fill(orderId, quantity, LIMIT_PRICE));

  const accountUpdateOfThePosition = (): FuturesAccountUpdate => ({
    e: 'ACCOUNT_UPDATE',
    E: 1,
    T: 1,
    a: {
      m: 'ORDER',
      B: [],
      P: [{ s: SYMBOL, pa: String(fakeFuturesAccount.positionQuantity()), ep: String(LIMIT_PRICE), bep: String(LIMIT_PRICE), cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }],
    },
  });

  const nextRequestForThePositionLock = (): Promise<{ running: Promise<unknown> }> => {
    const withPyramidLock = stream.withPyramidLock.bind(stream);
    return new Promise((resolve) => {
      vi.spyOn(stream, 'withPyramidLock').mockImplementationOnce((walletId, symbol, work) => {
        const running = withPyramidLock(walletId, symbol, work);
        resolve({ running });
        return running;
      });
    });
  };

  const nextWaitForThePlacement = (): Promise<void> => {
    const wait = entryPlacement.waitForEntryPlacement;
    return new Promise((resolve) => {
      vi.spyOn(entryPlacement, 'waitForEntryPlacement').mockImplementationOnce((executionId) => {
        resolve();
        return wait(executionId);
      });
    });
  };

  const nextProtectionResize = (): Promise<{ running: Promise<unknown> }> => {
    const resizing = stream as unknown as { resizeProtection: (...resize: unknown[]) => Promise<unknown> };
    const resizeProtection = resizing.resizeProtection.bind(stream);
    return new Promise((resolve) => {
      vi.spyOn(resizing, 'resizeProtection').mockImplementationOnce((...resize) => {
        const running = resizeProtection(...resize);
        resolve({ running });
        return running;
      });
    });
  };

  const runTheResizeAskedFor = async (): Promise<number> => {
    const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();
    if (resizeAsked) await executeDebouncedSlTpUpdate({ ctx: stream, executionId: resizeAsked, walletId: wallet.id, symbol: SYMBOL });
    resizeAsked = null;
    return fakeFuturesAccount.algoOrdersSubmitted() - submittedBefore;
  };

  const cancelsInTheApp: Array<[string, (orderId: string) => Promise<unknown>]> = [
    ['trading.cancelOrder', (orderId) => caller.trading.cancelOrder({ walletId: wallet.id, symbol: SYMBOL, orderId, marketType: 'FUTURES' })],
    ['futuresTrading.cancelOrder', (orderId) => caller.futuresTrading.cancelOrder({ walletId: wallet.id, symbol: SYMBOL, orderId })],
    ['trading.closeTradeExecution', async () => caller.trading.closeTradeExecution({ id: await pendingExecutionId() })],
    ['trading.cancelTradeExecution', async () => caller.trading.cancelTradeExecution({ id: await pendingExecutionId() })],
  ];

  const pendingExecutionId = async (): Promise<string> => {
    const [pending] = await executionsWith('pending');
    if (!pending) throw new Error('No pending execution');
    return pending.id;
  };

  const endTheOrderWhileASecondPartWaits = async (orderId: string, endTheOrder: () => Promise<unknown>): Promise<void> => {
    const stopRequested = createDeferred();
    const stopReleased = createDeferred();
    fakeFuturesAccount.beforeEachAlgoSubmission(() => {
      stopRequested.resolve();
      return stopReleased.promise;
    });

    const firstPart = reportFill(orderId, FIRST_PART);
    await stopRequested.promise;
    const secondPartQueued = nextRequestForThePositionLock();
    const secondPart = reportFill(orderId, SECOND_PART);
    await secondPartQueued;
    const endQueued = nextRequestForThePositionLock();
    const ending = endTheOrder();
    await Promise.race([ending, endQueued]);
    stopReleased.resolve();
    await Promise.all([firstPart, secondPart, ending]);
    await runTheResizeAskedFor();
  };

  const storedOrderStatus = async (orderId: string): Promise<string | undefined> => {
    const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
    return order?.status;
  };

  const executionsWith = (status: string) =>
    getTestDatabase()
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, status)));

  const onlyOpenExecution = async () => {
    const [execution, ...others] = await executionsWith('open');
    expect(others).toHaveLength(0);
    if (!execution) throw new Error('No open execution');
    return execution;
  };

  const expectOnePositionProtectedFor = async (quantity: number): Promise<void> => {
    const execution = await onlyOpenExecution();
    expect(parseFloat(execution.quantity)).toBeCloseTo(quantity, 8);
    expect(quantity).toBeCloseTo(fakeFuturesAccount.positionQuantity(), 8);
    expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(quantity));
    expect([execution.stopLossAlgoId, execution.takeProfitAlgoId]).toEqual(fakeFuturesAccount.workingAlgoIds());
  };

  const expectOnePositionProtectedForWhatIsStored = async (quantity: number): Promise<void> => {
    expect(parseFloat((await onlyOpenExecution()).quantity)).toBe(quantity);
    expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(quantity));
  };

  const expectThePendingRowToHoldWhatRests = async (orderId: string): Promise<void> => {
    const resting = fakeFuturesAccount.restingQuantity(orderId);
    const pendingRows = await executionsWith('pending');
    expect(pendingRows.map((row) => [row.entryOrderId, parseFloat(row.quantity)])).toEqual(resting > 0 ? [[orderId, resting]] : []);
  };

  describe('that opens the position', () => {
    it('protects the position from the first part and keeps one stop and one target for its quantity until the last one', async () => {
      const orderId = await placeProtectedLimitOrder();

      await reportFill(orderId, FIRST_PART);
      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);

      await reportFill(orderId, SECOND_PART);
      expect(await runTheResizeAskedFor()).toBe(PLACEMENTS_OF_ONE_PAIR);
      await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      await expectThePendingRowToHoldWhatRests(orderId);

      await reportFill(orderId, LAST_PART);
      expect(await runTheResizeAskedFor()).toBe(PLACEMENTS_OF_ONE_PAIR);
      await expectOnePositionProtectedFor(ORDER_QUANTITY);
      await expectThePendingRowToHoldWhatRests(orderId);

      const execution = await onlyOpenExecution();
      expect(execution).toMatchObject({ entryOrderId: orderId, entryOrderType: 'LIMIT' });
      expect(parseFloat(execution.entryPrice)).toBe(LIMIT_PRICE);
      expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(feeOf(ORDER_QUANTITY), 8);
    });

    it.each<OrderEnd>(['CANCELED', 'EXPIRED'])('keeps the protected position when the rest is %s after the first part', async (end) => {
      const orderId = await placeProtectedLimitOrder();
      await reportFill(orderId, FIRST_PART);

      await report(fakeFuturesAccount.end(orderId, end));

      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(feeOf(FIRST_PART), 8);
    });

    it.each<OrderEnd>(['CANCELED', 'EXPIRED'])('opens and protects a part that only the %s report shows', async (end) => {
      const orderId = await placeProtectedLimitOrder();
      fakeFuturesAccount.fillWithoutAReport(orderId, FIRST_PART, LIMIT_PRICE);

      await report(fakeFuturesAccount.end(orderId, end));

      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      const execution = await onlyOpenExecution();
      expect(execution).toMatchObject({ entryOrderId: orderId, entryOrderType: 'LIMIT' });
      expect(parseFloat(execution.entryPrice)).toBe(LIMIT_PRICE);
      expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(feeOf(FIRST_PART), 8);
    });

    it('adds to the open row a later part that only the cancel report shows', async () => {
      const orderId = await placeProtectedLimitOrder();
      await reportFill(orderId, FIRST_PART);
      fakeFuturesAccount.fillWithoutAReport(orderId, SECOND_PART, LIMIT_PRICE);

      await report(fakeFuturesAccount.end(orderId, 'CANCELED'));
      await runTheResizeAskedFor();

      await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(feeOf(FIRST_PART + SECOND_PART), 8);
    });

    it('keeps the part when its report and the cancel report arrive together', async () => {
      const orderId = await placeProtectedLimitOrder();
      const partReport = fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE);
      const cancelReport = fakeFuturesAccount.end(orderId, 'CANCELED');

      await Promise.all([report(partReport), report(cancelReport)]);

      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(feeOf(FIRST_PART), 8);
    });

    it.each<OrderEndWithNoFill>(['CANCELED', 'EXPIRED', 'REJECTED'])('only cancels the pending row when nothing was filled and the order is %s', async (end) => {
      const orderId = await placeProtectedLimitOrder();

      await report(fakeFuturesAccount.end(orderId, end));

      expect(await executionsWith('open')).toHaveLength(0);
      expect((await executionsWith('cancelled')).map((row) => row.entryOrderId)).toEqual([orderId]);
      expect(fakeFuturesAccount.algoOrdersSubmitted()).toBe(0);
    });

    it('opens the pending row itself when the whole order fills in one report', async () => {
      const orderId = await placeProtectedLimitOrder();
      const [pending] = await executionsWith('pending');

      await reportFill(orderId, ORDER_QUANTITY);

      await expectOnePositionProtectedFor(ORDER_QUANTITY);
      await expectThePendingRowToHoldWhatRests(orderId);
      const execution = await onlyOpenExecution();
      expect(execution.id).toBe(pending!.id);
      expect(parseFloat(execution.entryFee ?? '0')).toBeCloseTo(feeOf(ORDER_QUANTITY), 8);
      expect(resizeAsked).toBeNull();
    });

    it('opens one row with the whole quantity when the reports of two parts arrive together', async () => {
      const orderId = await placeProtectedLimitOrder();
      const firstReport = fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE);
      const lastReport = fakeFuturesAccount.fill(orderId, ORDER_QUANTITY - FIRST_PART, LIMIT_PRICE);

      await Promise.all([report(firstReport), report(lastReport)]);
      await runTheResizeAskedFor();

      await expectOnePositionProtectedFor(ORDER_QUANTITY);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(feeOf(ORDER_QUANTITY), 8);
    });

    it('changes nothing when the last report is delivered again', async () => {
      const orderId = await placeProtectedLimitOrder();
      await reportFill(orderId, FIRST_PART);
      const lastReport = fakeFuturesAccount.fill(orderId, ORDER_QUANTITY - FIRST_PART, LIMIT_PRICE);
      await report(lastReport);
      await runTheResizeAskedFor();
      const executionBefore = await onlyOpenExecution();

      await report(lastReport);

      expect(await onlyOpenExecution()).toEqual(executionBefore);
      expect(await runTheResizeAskedFor()).toBe(0);
      await expectOnePositionProtectedFor(ORDER_QUANTITY);
    });

    it('ignores the report of a part that arrives after a later one', async () => {
      const orderId = await placeProtectedLimitOrder();
      const lateReport = fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE);
      const laterReport = fakeFuturesAccount.fill(orderId, SECOND_PART, LIMIT_PRICE);

      await report(laterReport);
      await report(lateReport);

      await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    it('stays one position with one stop and one target when the position sync runs between two parts', async () => {
      const orderId = await placeProtectedLimitOrder();
      await reportFill(orderId, FIRST_PART);

      await positionSyncService.syncWallet(wallet);

      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);

      await reportFill(orderId, ORDER_QUANTITY - FIRST_PART);
      await runTheResizeAskedFor();
      await expectOnePositionProtectedFor(ORDER_QUANTITY);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    it('leaves a part not reported yet to its report when the position sync runs before it', async () => {
      const orderId = await placeProtectedLimitOrder();
      await reportFill(orderId, FIRST_PART);
      const lateReport = fakeFuturesAccount.fill(orderId, SECOND_PART, LIMIT_PRICE);

      const firstSync = await positionSyncService.syncWallet(wallet);
      const secondSync = await positionSyncService.syncWallet(wallet);

      expect([firstSync.changes, secondSync.changes]).toMatchObject([
        { unknownPositions: [], updatedPositions: [], orphanedPositions: [] },
        { unknownPositions: [], updatedPositions: [], orphanedPositions: [] },
      ]);
      expect(parseFloat((await onlyOpenExecution()).quantity)).toBe(FIRST_PART);
      expect((await executionsWith('pending')).map((row) => parseFloat(row.quantity))).toEqual([ORDER_QUANTITY - FIRST_PART]);
      expect(resizeAsked).toBeNull();

      await report(lateReport);
      await runTheResizeAskedFor();
      await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    describe('with a second part that is never reported', () => {
      const waitUntilThePositionSyncTakesTheSecondPart = async (): Promise<string> => {
        const orderId = await placeProtectedLimitOrder();
        await reportFill(orderId, FIRST_PART);
        fakeFuturesAccount.fillWithoutAReport(orderId, SECOND_PART, LIMIT_PRICE);
        for (let cycle = 1; cycle <= MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY; cycle++) await positionSyncService.syncWallet(wallet);
        expect(parseFloat((await onlyOpenExecution()).quantity)).toBe(FIRST_PART);
        await positionSyncService.syncWallet(wallet);
        expect(parseFloat((await onlyOpenExecution()).quantity)).toBe(FIRST_PART + SECOND_PART);
        return orderId;
      };

      const replayInOrderSync = (orderId: string, executedQuantity: number) =>
        openPendingEntryOfFilledOrder({
          walletId: wallet.id,
          symbol: SYMBOL,
          orderId,
          executedQty: String(executedQuantity),
          avgPrice: String(LIMIT_PRICE),
          lastChangedAt: LONG_AGO,
          exchangePositionAmount: fakeFuturesAccount.positionQuantity(),
        });

      beforeEach(() => {
        vi.spyOn(binanceFuturesUserStreamService, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId) => {
          resizeAsked = executionId;
        });
      });

      it('protects it with the rest of the position once the position sync takes it', async () => {
        await waitUntilThePositionSyncTakesTheSecondPart();

        await runTheResizeAskedFor();

        await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      });

      it('counts it once when order sync replays the order filled to the end', async () => {
        const orderId = await waitUntilThePositionSyncTakesTheSecondPart();
        fakeFuturesAccount.fillWithoutAReport(orderId, LAST_PART, LIMIT_PRICE);

        expect(await replayInOrderSync(orderId, ORDER_QUANTITY)).toBe('OPENED');
        await runTheResizeAskedFor();

        await expectOnePositionProtectedFor(ORDER_QUANTITY);
        expect(await executionsWith('pending')).toEqual([]);
      });

      it('counts it once when order sync replays the order cancelled after it', async () => {
        const orderId = await waitUntilThePositionSyncTakesTheSecondPart();

        expect(await replayInOrderSync(orderId, FIRST_PART + SECOND_PART)).toBe('OPENED');
        await runTheResizeAskedFor();

        await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
        expect(await executionsWith('pending')).toEqual([]);
      });

      it.each<[string, (orderId: string) => Promise<unknown>]>([
        ['the cancel report comes', (orderId) => report(fakeFuturesAccount.end(orderId, 'CANCELED'))],
        ['the owner cancels the rest in the app', (orderId) => caller.trading.cancelOrder({ walletId: wallet.id, symbol: SYMBOL, orderId, marketType: 'FUTURES' })],
      ])('counts it once when %s', async (_end, endTheOrder) => {
        const orderId = await waitUntilThePositionSyncTakesTheSecondPart();

        await endTheOrder(orderId);
        await runTheResizeAskedFor();

        await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
        expect(await executionsWith('pending')).toEqual([]);
      });

      const endsOfTheOrder: Array<[string, (orderId: string) => Promise<unknown>]> = [
        ['the cancel report comes', (orderId) => report(fakeFuturesAccount.end(orderId, 'CANCELED'))],
        ['the owner cancels the rest in the app', (orderId) => caller.trading.cancelOrder({ walletId: wallet.id, symbol: SYMBOL, orderId, marketType: 'FUTURES' })],
      ];
      const positionsThatCannotBeRead: Array<[string, () => () => void]> = [
        ['has no stream connection', () => {
          const connection = stream.connections.get(wallet.id)!;
          stream.connections.clear();
          return () => stream.connections.set(wallet.id, connection);
        }],
        ['gets no answer to the position read', () => {
          const read = vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockRejectedValue({ code: -1000, message: 'An unknown error occurred.' });
          return () => read.mockRestore();
        }],
      ];
      const casesWithoutThePosition = endsOfTheOrder.flatMap(([end, endTheOrder]) =>
        positionsThatCannotBeRead.map(([state, blockTheRead]) => ({ end, state, endTheOrder, blockTheRead })));

      it.each(casesWithoutThePosition)('never counts it twice when $end and the wallet $state', async ({ endTheOrder, blockTheRead }) => {
        const orderId = await waitUntilThePositionSyncTakesTheSecondPart();
        await runTheResizeAskedFor();
        const readAgain = blockTheRead();

        await endTheOrder(orderId);

        expect(parseFloat((await onlyOpenExecution()).quantity)).toBe(FIRST_PART + SECOND_PART);
        expect(resizeAsked).toBeNull();
        expect(await executionsWith('pending')).toEqual([]);

        readAgain();
        await positionSyncService.syncWallet(wallet);
        await runTheResizeAskedFor();
        await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      });

      it.each(casesWithoutThePosition)('is taken and protected by the next position sync when $end before any sync and the wallet $state', async ({ endTheOrder, blockTheRead }) => {
        const orderId = await placeProtectedLimitOrder();
        await reportFill(orderId, FIRST_PART);
        fakeFuturesAccount.fillWithoutAReport(orderId, SECOND_PART, LIMIT_PRICE);
        const readAgain = blockTheRead();

        await endTheOrder(orderId);
        await expectOnePositionProtectedForWhatIsStored(FIRST_PART);

        readAgain();
        await positionSyncService.syncWallet(wallet);
        await runTheResizeAskedFor();
        await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
        expect(await executionsWith('pending')).toEqual([]);
      });

      it('counts it once when the next report comes after all', async () => {
        const orderId = await waitUntilThePositionSyncTakesTheSecondPart();

        await reportFill(orderId, LAST_PART);
        await runTheResizeAskedFor();

        await expectOnePositionProtectedFor(ORDER_QUANTITY);
        expect(await executionsWith('pending')).toEqual([]);
      });
    });

    it('still takes a smaller position from the position sync while the rest of the order waits', async () => {
      const orderId = await placeProtectedLimitOrder();
      await reportFill(orderId, FIRST_PART);
      fakeFuturesAccount.hold(FIRST_PART - SECOND_PART, LIMIT_PRICE);

      await positionSyncService.syncWallet(wallet);

      expect(parseFloat((await onlyOpenExecution()).quantity)).toBeCloseTo(FIRST_PART - SECOND_PART, 8);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    it('ends with one stop and one target when the account shows the next part while those of the first are being placed', async () => {
      vi.mocked(stream.scheduleDebouncedSlTpUpdate).mockRestore();
      const orderId = await placeProtectedLimitOrder();
      const stopRequested = createDeferred();
      const stopReleased = createDeferred();
      fakeFuturesAccount.beforeEachAlgoSubmission(() => {
        stopRequested.resolve();
        return stopReleased.promise;
      });

      const firstPart = reportFill(orderId, FIRST_PART);
      await stopRequested.promise;
      fakeFuturesAccount.fillWithoutAReport(orderId, SECOND_PART, LIMIT_PRICE);
      const waitStarted = nextWaitForThePlacement();
      const resizeStarted = nextProtectionResize();
      await handleAccountUpdate(stream, wallet.id, accountUpdateOfThePosition());
      await waitStarted;
      stopReleased.resolve();
      await firstPart;
      const { running: resize } = await resizeStarted;
      await resize;

      await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
    });

    it('opens the part as a position of its own when the open position closes while the part is merged into it', async () => {
      const heldExecutionId = await holdProtectedPosition();
      const orderId = await placeProtectedLimitOrder();
      const account = new fakeFuturesAccount.Client();
      const readPositions = account.getPositionsV3.bind(account);
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockImplementationOnce(async () => {
        for (const algoId of fakeFuturesAccount.workingAlgoIds()) await account.cancelAlgoOrder({ algoId: Number(algoId) });
        fakeFuturesAccount.hold(FIRST_PART, LIMIT_PRICE);
        await getTestDatabase().update(tradeExecutions).set({ status: 'closed', closedAt: new Date() }).where(eq(tradeExecutions.id, heldExecutionId));
        return readPositions();
      });

      await reportFill(orderId, FIRST_PART);

      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    it('places one stop and one target per part when the OCO switch is off', async () => {
      const orderId = await placeProtectedLimitOrder('INDEPENDENT');

      await reportFill(orderId, FIRST_PART);
      await reportFill(orderId, ORDER_QUANTITY - FIRST_PART);

      expect(fakeFuturesAccount.workingProtection()).toEqual([
        ['STOP_MARKET', STOP_LOSS, FIRST_PART],
        ['STOP_MARKET', STOP_LOSS, 0.007],
        ['TAKE_PROFIT_MARKET', TAKE_PROFIT, FIRST_PART],
        ['TAKE_PROFIT_MARKET', TAKE_PROFIT, 0.007],
      ]);
      expect(parseFloat((await onlyOpenExecution()).quantity)).toBe(ORDER_QUANTITY);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    it('tells the user once that the position opened', async () => {
      const orderId = await placeProtectedLimitOrder();

      await reportFill(orderId, FIRST_PART);
      await reportFill(orderId, SECOND_PART);
      await reportFill(orderId, LAST_PART);

      expect(mockEmitTradeNotification.mock.calls.map(([, notification]) => (notification as { type: string }).type)).toEqual(['POSITION_OPENED']);
    });

    it('refuses to cancel the open part and leaves its protection and what still rests in place', async () => {
      const orderId = await placeProtectedLimitOrder();
      await reportFill(orderId, FIRST_PART);
      const openPart = await onlyOpenExecution();

      await expect(caller.trading.cancelTradeExecution({ id: openPart.id })).rejects.toThrow('already triggered');

      await expectOnePositionProtectedFor(FIRST_PART);
      expect(fakeFuturesAccount.restingQuantity(orderId)).toBe(SECOND_PART + LAST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
    });
  });

  describe('that ends while a part waits for the protection of the part before it', () => {
    it.each<OrderEnd>(['CANCELED', 'EXPIRED'])('opens and protects the waiting part when the %s report arrives', async (end) => {
      const orderId = await placeProtectedLimitOrder();

      await endTheOrderWhileASecondPartWaits(orderId, () => report(fakeFuturesAccount.end(orderId, end)));

      await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(feeOf(FIRST_PART + SECOND_PART), 8);
    });

    it.each(cancelsInTheApp)('opens and protects the waiting part when %s cancels the rest', async (_name, cancelInTheApp) => {
      const orderId = await placeProtectedLimitOrder();

      await endTheOrderWhileASecondPartWaits(orderId, () => cancelInTheApp(orderId));

      await expectOnePositionProtectedFor(FIRST_PART + SECOND_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(await storedOrderStatus(orderId)).toBe('CANCELED');
    });
  });

  describe.each(cancelsInTheApp)('that %s cancels', (_name, cancelInTheApp) => {
    it('opens a part once when its report arrives after the cancel', async () => {
      const orderId = await placeProtectedLimitOrder();
      const lateReport = fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE);

      await cancelInTheApp(orderId);
      await report(lateReport);
      await report(fakeFuturesAccount.end(orderId, 'CANCELED'));

      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(feeOf(FIRST_PART), 8);
    });

    it('answers without an error and leaves the row pending when what was executed cannot be read', async () => {
      const orderId = await placeProtectedLimitOrder();
      const lateReport = fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE);
      const askedToCancel = vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder');
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getOrder').mockRejectedValue({ code: -1000, message: 'An unknown error occurred.' });

      await cancelInTheApp(orderId);

      expect((await executionsWith('pending')).map((row) => row.entryOrderId)).toEqual([orderId]);
      expect(await executionsWith('cancelled')).toHaveLength(0);
      expect(await storedOrderStatus(orderId)).toBe('NEW');
      expect(askedToCancel).toHaveBeenCalledTimes(1);

      await report(lateReport);
      await report(fakeFuturesAccount.end(orderId, 'CANCELED'));
      await expectOnePositionProtectedFor(FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    it('only cancels the row when nothing was filled', async () => {
      const orderId = await placeProtectedLimitOrder();

      await cancelInTheApp(orderId);

      expect(await executionsWith('open')).toHaveLength(0);
      expect(await executionsWith('pending')).toHaveLength(0);
      expect(await executionsWith('cancelled')).toHaveLength(1);
      expect(await storedOrderStatus(orderId)).toBe('CANCELED');
      expect(fakeFuturesAccount.algoOrdersSubmitted()).toBe(0);
    });
  });

  describe('that opens the position in one report', () => {
    it.each([
      ['the close of the previous position looks for a leftover', () => stream.closeResidualPosition(wallet.id, SYMBOL, PREVIOUS_EXECUTION_ID)],
      ['the position sync runs', () => positionSyncService.syncWallet(wallet).then(() => undefined)],
    ])('keeps the position and its protection when %s while the stop is being placed', async (_moment, runMeanwhile) => {
      const orderId = await placeProtectedLimitOrder();
      const stopRequested = createDeferred();
      const stopReleased = createDeferred();
      fakeFuturesAccount.beforeEachAlgoSubmission(() => {
        stopRequested.resolve();
        return stopReleased.promise;
      });

      const filling = reportFill(orderId, ORDER_QUANTITY);
      await stopRequested.promise;
      await runMeanwhile();
      stopReleased.resolve();
      await filling;

      await expectOnePositionProtectedFor(ORDER_QUANTITY);
      await expectThePendingRowToHoldWhatRests(orderId);
    });
  });

  describe('that adds to an open position', () => {
    it('resizes the one stop and the one target of the position at every part', async () => {
      const positionId = await holdProtectedPosition();
      const orderId = await placeLimitOrder();
      let held = HELD_QUANTITY;

      for (const part of [FIRST_PART, SECOND_PART, LAST_PART]) {
        await reportFill(orderId, part);
        held = Number((held + part).toFixed(8));
        expect(await runTheResizeAskedFor()).toBe(PLACEMENTS_OF_ONE_PAIR);
        await expectOnePositionProtectedFor(held);
        await expectThePendingRowToHoldWhatRests(orderId);
      }

      const position = await onlyOpenExecution();
      expect(position.id).toBe(positionId);
      expect(parseFloat(position.entryFee ?? '0')).toBeCloseTo(HELD_ENTRY_FEE + feeOf(ORDER_QUANTITY), 8);
    });

    it.each<OrderEnd>(['CANCELED', 'EXPIRED'])('keeps what was executed and its fee when the rest is %s after the first part', async (end) => {
      await holdProtectedPosition();
      const orderId = await placeLimitOrder();
      await reportFill(orderId, FIRST_PART);
      await runTheResizeAskedFor();

      await report(fakeFuturesAccount.end(orderId, end));

      expect(resizeAsked).toBeNull();
      await expectOnePositionProtectedFor(HELD_QUANTITY + FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(HELD_ENTRY_FEE + feeOf(FIRST_PART), 8);
    });

    it.each<OrderEnd>(['CANCELED', 'EXPIRED'])('merges a part that only the %s report shows', async (end) => {
      await holdProtectedPosition();
      const orderId = await placeLimitOrder();
      fakeFuturesAccount.fillWithoutAReport(orderId, FIRST_PART, LIMIT_PRICE);

      await report(fakeFuturesAccount.end(orderId, end));

      expect(await runTheResizeAskedFor()).toBe(PLACEMENTS_OF_ONE_PAIR);
      await expectOnePositionProtectedFor(HELD_QUANTITY + FIRST_PART);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(HELD_ENTRY_FEE + feeOf(FIRST_PART), 8);
    });

    it('merges the whole order in one report', async () => {
      await holdProtectedPosition();
      const orderId = await placeLimitOrder();

      await reportFill(orderId, ORDER_QUANTITY);

      expect(await runTheResizeAskedFor()).toBe(PLACEMENTS_OF_ONE_PAIR);
      await expectOnePositionProtectedFor(HELD_QUANTITY + ORDER_QUANTITY);
      await expectThePendingRowToHoldWhatRests(orderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(HELD_ENTRY_FEE + feeOf(ORDER_QUANTITY), 8);
    });

    it('tells the user once, with the quantity of the whole order', async () => {
      await holdProtectedPosition();
      const orderId = await placeLimitOrder();

      await reportFill(orderId, FIRST_PART);
      await reportFill(orderId, ORDER_QUANTITY - FIRST_PART);

      expect(mockEmitTradeNotification).toHaveBeenCalledTimes(1);
      expect(mockEmitTradeNotification).toHaveBeenCalledWith(wallet.id, expect.objectContaining({
        type: 'POSITION_PYRAMIDED',
        body: expect.stringContaining(`+${ORDER_QUANTITY} @`),
      }));
    });

    it('protects the added quantity without counting it twice when the position already holds the fill and there is no connection', async () => {
      const positionId = await holdProtectedPosition();
      const orderId = await placeProtectedLimitOrder('INDEPENDENT');
      const [pending] = await executionsWith('pending');
      fakeFuturesAccount.fillWithoutAReport(orderId, ORDER_QUANTITY, LIMIT_PRICE);
      const quantityWrittenByThePositionSync = fakeFuturesAccount.positionQuantity();
      await getTestDatabase()
        .update(tradeExecutions)
        .set({ quantity: String(quantityWrittenByThePositionSync) })
        .where(eq(tradeExecutions.id, positionId));
      stream.connections.clear();

      await handlePendingFill({
        ctx: stream,
        walletId: wallet.id,
        pendingExecutionId: pending!.id,
        symbol: SYMBOL,
        orderId,
        fillPrice: LIMIT_PRICE,
        executedQuantity: ORDER_QUANTITY,
        quantityToMerge: 0,
        quantityToProtect: ORDER_QUANTITY,
        commission: '0',
        commissionAsset: '',
        filledAt: Date.now(),
      });

      expect(parseFloat((await onlyOpenExecution()).quantity)).toBe(quantityWrittenByThePositionSync);
      expect(fakeFuturesAccount.workingProtection()).toEqual([
        ['STOP_MARKET', STOP_LOSS, ORDER_QUANTITY],
        ['STOP_MARKET', STOP_LOSS, HELD_QUANTITY],
        ['TAKE_PROFIT_MARKET', TAKE_PROFIT, ORDER_QUANTITY],
        ['TAKE_PROFIT_MARKET', TAKE_PROFIT, HELD_QUANTITY],
      ]);
      await expectThePendingRowToHoldWhatRests(orderId);
    });

    it('counts the fee of every trade when the line of the rest is moved between two parts', async () => {
      await holdProtectedPosition();
      const orderId = await placeLimitOrder();
      await reportFill(orderId, FIRST_PART);
      const [pending] = await executionsWith('pending');

      await caller.trading.updatePendingEntry({ id: pending!.id, newPrice: PRICE_AFTER_THE_MOVE });
      const movedOrderId = fakeFuturesAccount.lastOrderId();
      await expectThePendingRowToHoldWhatRests(movedOrderId);
      await reportFill(movedOrderId, SECOND_PART);
      await reportFill(movedOrderId, LAST_PART);

      expect(movedOrderId).not.toBe(orderId);
      await expectThePendingRowToHoldWhatRests(movedOrderId);
      expect(parseFloat((await onlyOpenExecution()).entryFee ?? '0')).toBeCloseTo(HELD_ENTRY_FEE + feeOf(ORDER_QUANTITY), 8);
    });
  });

  it('stores the order as filled when its last part opens', async () => {
    const orderId = await placeProtectedLimitOrder();

    await reportFill(orderId, FIRST_PART);
    await reportFill(orderId, ORDER_QUANTITY - FIRST_PART);

    const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
    expect(order).toMatchObject({ status: 'FILLED', executedQty: String(ORDER_QUANTITY) });
  });
});
