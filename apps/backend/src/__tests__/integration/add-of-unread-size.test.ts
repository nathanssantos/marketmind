import { USDMClient, type WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const { TRIES, waitingTries, mockEmitNotification } = vi.hoisted(() => ({
  TRIES: 3,
  waitingTries: [] as Array<() => void>,
  mockEmitNotification: vi.fn(),
}));

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/protection/protection-retry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/protection/protection-retry')>()),
  scheduleProtectionRetry: (retriesDone: number, retry: () => void) => {
    if (retriesDone >= TRIES) return null;
    waitingTries.push(retry);
    return {
      cancel: () => {
        const index = waitingTries.indexOf(retry);
        if (index !== -1) waitingTries.splice(index, 1);
      },
    };
  },
}));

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
      if (property === 'emitNotification') return mockEmitNotification;
      return typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService, type BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import { settleSizeToConfirm } from '../../services/user-stream/size-to-confirm';

const SYMBOL = 'BTCUSDT';
const LIMIT_PRICE = 49_800;
const TRIGGER_PRICE = 50_200;
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 52_000;
const HELD_QUANTITY = 0.02;
const ADDED_QUANTITY = 0.01;
const UNREPORTED_PART = 0.003;
const QUANTITY_AFTER_THE_ADD = 0.03;
const ONE_PAIR = 2;
const EXCHANGE_TIME = 1_700_000_000_000;

const stopAndTargetFor = (quantity: number) => [
  ['STOP_MARKET', STOP_LOSS, quantity],
  ['TAKE_PROFIT_MARKET', TAKE_PROFIT, quantity],
];

describe('an add to a live futures position while the exchange does not answer the read of the position', () => {
  let stream: BinanceFuturesUserStreamService;
  let wallet: Wallet;
  let caller: ReturnType<typeof createAuthenticatedCaller>;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    waitingTries.length = 0;
    mockEmitNotification.mockClear();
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
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: new USDMClient(),
    });
  });

  afterEach(() => {
    stream.shutdown();
    stream.connections.clear();
    vi.restoreAllMocks();
  });

  const holdPosition = async ({ isProtected }: { isProtected: boolean }): Promise<string> => {
    const quantity = String(HELD_QUANTITY);
    const executionId = generateEntityId();
    fakeFuturesAccount.hold(HELD_QUANTITY, fakeFuturesAccount.MARK_PRICE);
    await getTestDatabase().insert(tradeExecutions).values({
      id: executionId, userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', quantity,
      entryPrice: String(fakeFuturesAccount.MARK_PRICE), openedAt: new Date(), status: 'open', entryOrderType: 'MARKET',
      marketType: 'FUTURES', leverage: 10,
    });
    if (!isProtected) return executionId;

    const account = new fakeFuturesAccount.Client();
    const protection = { symbol: SYMBOL, side: 'SELL' as const, quantity, reduceOnly: 'true' };
    const stop = await account.submitNewAlgoOrder({ ...protection, type: 'STOP_MARKET', triggerPrice: String(STOP_LOSS) });
    const target = await account.submitNewAlgoOrder({ ...protection, type: 'TAKE_PROFIT_MARKET', triggerPrice: String(TAKE_PROFIT) });
    await getTestDatabase().update(tradeExecutions).set({
      stopLoss: String(STOP_LOSS), stopLossAlgoId: String(stop.algoId), stopLossIsAlgo: true,
      takeProfit: String(TAKE_PROFIT), takeProfitAlgoId: String(target.algoId), takeProfitIsAlgo: true,
    }).where(eq(tradeExecutions.id, executionId));
    return executionId;
  };

  const placeAdd = async (type: 'LIMIT' | 'STOP_MARKET'): Promise<string> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type, quantity: String(ADDED_QUANTITY),
      referencePrice: fakeFuturesAccount.MARK_PRICE,
      ...(type === 'LIMIT' ? { price: String(LIMIT_PRICE) } : { stopPrice: String(TRIGGER_PRICE) }),
    });
    return fakeFuturesAccount.lastOrderId();
  };

  const failTheReads = () => vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockRejectedValue(new Error('Read timed out'));

  const accountUpdate = (transactionTime = EXCHANGE_TIME): Promise<void> => {
    const event: FuturesAccountUpdate = {
      e: 'ACCOUNT_UPDATE', E: transactionTime, T: transactionTime,
      a: {
        m: 'ORDER', B: [],
        P: [{ s: SYMBOL, pa: String(fakeFuturesAccount.positionQuantity()), ep: String(LIMIT_PRICE), bep: '0', cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }],
      },
    };
    return handleAccountUpdate(stream, wallet.id, event);
  };

  const reportTheAddWithoutItsFirstPart = async (): Promise<void> => {
    const orderId = await placeAdd('LIMIT');
    fakeFuturesAccount.fillWithoutAReport(orderId, UNREPORTED_PART, LIMIT_PRICE);
    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, ADDED_QUANTITY - UNREPORTED_PART, LIMIT_PRICE));
  };

  const readExecution = async (executionId: string) => {
    const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
    if (!execution) throw new Error('No execution');
    return execution;
  };

  const expectStoredQuantity = async (executionId: string, quantity: number): Promise<void> => {
    expect(parseFloat((await readExecution(executionId)).quantity)).toBe(quantity);
    const pending = await getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'pending')));
    expect(pending).toHaveLength(0);
  };

  const expectOneResizeTo = async (executionId: string, quantity: number, submittedBefore: number): Promise<void> => {
    await vi.waitFor(async () => {
      const execution = await readExecution(executionId);
      expect([execution.stopLossAlgoId, execution.takeProfitAlgoId]).toEqual(fakeFuturesAccount.workingAlgoIds());
      expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(quantity));
    }, { timeout: 5_000 });
    expect(fakeFuturesAccount.algoOrdersSubmitted() - submittedBefore).toBe(ONE_PAIR);
  };

  const runNextTry = (): void => {
    const next = waitingTries.shift();
    if (!next) throw new Error('No try is waiting');
    next();
  };

  const failEveryTryButTheLast = async (): Promise<void> => {
    for (let done = 1; done < TRIES; done += 1) {
      runNextTry();
      await vi.waitFor(() => expect(waitingTries).toHaveLength(1));
    }
  };

  const noticeKeys = (): string[] => mockEmitNotification.mock.calls.map(([, notice]) => notice.translation.key);

  it('does not add a fill whose size the account update already brought', async () => {
    const executionId = await holdPosition({ isProtected: true });
    const orderId = await placeAdd('LIMIT');
    const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();
    const fill = fakeFuturesAccount.fill(orderId, ADDED_QUANTITY, LIMIT_PRICE);
    failTheReads();

    await accountUpdate();
    await handleOrderUpdate(stream, wallet.id, fill);

    await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
    await expectOneResizeTo(executionId, QUANTITY_AFTER_THE_ADD, submittedBefore);
    expect(waitingTries).toHaveLength(0);
  });

  it('adds a fill that no account update has brought yet, and the update that follows changes nothing', async () => {
    const executionId = await holdPosition({ isProtected: true });
    const orderId = await placeAdd('LIMIT');
    const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();
    const fill = fakeFuturesAccount.fill(orderId, ADDED_QUANTITY, LIMIT_PRICE);
    failTheReads();

    await handleOrderUpdate(stream, wallet.id, fill);
    await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
    await accountUpdate();

    await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
    await expectOneResizeTo(executionId, QUANTITY_AFTER_THE_ADD, submittedBefore);
  });

  describe('when nothing tells whether the stored size already holds the fill', () => {
    it('adds nothing, keeps the stop, and covers the whole position once a later read works', async () => {
      const executionId = await holdPosition({ isProtected: true });
      const reads = failTheReads();
      await reportTheAddWithoutItsFirstPart();
      const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();
      await expectStoredQuantity(executionId, HELD_QUANTITY);
      expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(HELD_QUANTITY));

      runNextTry();
      await vi.waitFor(() => expect(waitingTries).toHaveLength(1));
      await expectStoredQuantity(executionId, HELD_QUANTITY);

      reads.mockRestore();
      runNextTry();

      await expectOneResizeTo(executionId, QUANTITY_AFTER_THE_ADD, submittedBefore);
      await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
      expect(waitingTries).toHaveLength(0);
      expect(noticeKeys()).toEqual([]);
    });

    it('keeps the old stop and target and tells the owner about each only after the last try', async () => {
      const executionId = await holdPosition({ isProtected: true });
      failTheReads();
      await reportTheAddWithoutItsFirstPart();
      const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();

      await failEveryTryButTheLast();
      expect(noticeKeys()).toEqual([]);
      runNextTry();

      await vi.waitFor(() => expect(noticeKeys()).toEqual(['stopResizeGivenUp', 'targetResizeGivenUp']));
      expect(mockEmitNotification.mock.calls[0]![1].translation.params).toMatchObject({ symbol: SYMBOL, quantity: String(QUANTITY_AFTER_THE_ADD) });
      expect(waitingTries).toHaveLength(0);
      await expectStoredQuantity(executionId, HELD_QUANTITY);
      expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(HELD_QUANTITY));
      expect(fakeFuturesAccount.algoOrdersSubmitted()).toBe(submittedBefore);
    });

    it('places nothing and says nothing for a position without a stop and a target', async () => {
      const executionId = await holdPosition({ isProtected: false });
      const reads = failTheReads();
      await reportTheAddWithoutItsFirstPart();

      await failEveryTryButTheLast();
      runNextTry();
      const readsOfEveryTry = 1 + TRIES;
      await vi.waitFor(() => expect(reads.mock.calls.length).toBeGreaterThanOrEqual(readsOfEveryTry));
      await stream.withPyramidLock(wallet.id, SYMBOL, () => readExecution(executionId));

      expect(waitingTries).toHaveLength(0);
      expect(noticeKeys()).toEqual([]);
      expect(fakeFuturesAccount.algoOrdersSubmitted()).toBe(0);
    });

    it.each<[string, Array<() => Promise<unknown>>]>([
      ['position sync brings the size before an account update', [() => positionSyncService.syncWallet(wallet), () => accountUpdate(EXCHANGE_TIME + 1)]],
      ['an account update brings the size before position sync', [() => accountUpdate(EXCHANGE_TIME + 1), () => positionSyncService.syncWallet(wallet)]],
    ])('resizes once and stops waiting when %s', async (_order, updates) => {
      const executionId = await holdPosition({ isProtected: true });
      const reads = failTheReads();
      await reportTheAddWithoutItsFirstPart();
      const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();
      reads.mockRestore();

      for (const update of updates) await update();

      expect(waitingTries).toHaveLength(0);
      await expectOneResizeTo(executionId, QUANTITY_AFTER_THE_ADD, submittedBefore);
      await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
      expect(noticeKeys()).toEqual([]);
    });

    it('resizes once and stops waiting at the next try when only an account update brings the size', async () => {
      const executionId = await holdPosition({ isProtected: true });
      failTheReads();
      await reportTheAddWithoutItsFirstPart();
      const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();

      await accountUpdate(EXCHANGE_TIME + 1);
      runNextTry();

      await expectOneResizeTo(executionId, QUANTITY_AFTER_THE_ADD, submittedBefore);
      await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
      expect(waitingTries).toHaveLength(0);
      expect(noticeKeys()).toEqual([]);
    });

    it('stops waiting when position sync finds the stored size already right', async () => {
      const executionId = await holdPosition({ isProtected: false });
      const reads = failTheReads();
      await getTestDatabase().update(tradeExecutions).set({ quantity: String(QUANTITY_AFTER_THE_ADD) }).where(eq(tradeExecutions.id, executionId));
      await reportTheAddWithoutItsFirstPart();
      await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
      expect(waitingTries).toHaveLength(1);
      reads.mockRestore();

      await positionSyncService.syncWallet(wallet);

      expect(waitingTries).toHaveLength(0);
      await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
    });

    it('keeps waiting when the position was read before the fill', async () => {
      await holdPosition({ isProtected: true });
      failTheReads();
      const readBeforeTheFill = Date.now() - 1;
      await reportTheAddWithoutItsFirstPart();

      await settleSizeToConfirm({ walletId: wallet.id, symbol: SYMBOL, readStartedAt: readBeforeTheFill });

      expect(waitingTries).toHaveLength(1);
    });
  });

  it('covers a conditional add whose size could not be read when it triggered', async () => {
    const executionId = await holdPosition({ isProtected: true });
    await placeAdd('STOP_MARKET');
    const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();
    const algoId = fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);
    const reads = failTheReads();

    await handleAlgoOrderUpdate(stream, wallet.id, {
      e: 'ALGO_UPDATE', E: EXCHANGE_TIME, T: EXCHANGE_TIME,
      o: { aid: Number(algoId), caid: `client-${algoId}`, at: 'CONDITIONAL', s: SYMBOL, S: 'BUY', o: 'STOP_MARKET', X: 'TRIGGERED', q: String(ADDED_QUANTITY), tp: String(TRIGGER_PRICE) },
    } as FuturesAlgoOrderUpdate);
    await expectStoredQuantity(executionId, HELD_QUANTITY);
    reads.mockRestore();
    runNextTry();

    await expectOneResizeTo(executionId, QUANTITY_AFTER_THE_ADD, submittedBefore);
    await expectStoredQuantity(executionId, QUANTITY_AFTER_THE_ADD);
  });
});
