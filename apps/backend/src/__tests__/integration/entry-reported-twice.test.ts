import { USDMClient, type WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import type { FuturesAlgoOrderUpdate, FuturesConditionalOrderReject } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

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
    get: (_target, property) => (typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined),
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { handleConditionalOrderReject } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const SYMBOL = 'BTCUSDT';
const ENTRY_QUANTITY = 0.01;
const HELD_QUANTITY = 0.02;
const TRIGGER_PRICE = 50_200;
const LIMIT_PRICE = 49_800;
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 52_000;
const EXCHANGE_TIME = 1_700_000_000_000;
const DELAYS_BETWEEN_THE_REPORTS_MS = [0, 1, 2, 4, 8, 16, 32];
const ONE_STOP_AND_ONE_TARGET = [
  ['STOP_MARKET', STOP_LOSS, ENTRY_QUANTITY],
  ['TAKE_PROFIT_MARKET', TAKE_PROFIT, ENTRY_QUANTITY],
];

type Side = 'LONG' | 'SHORT';

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

describe('an entry order of a live futures wallet whose report is handled twice', () => {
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
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey: encryptApiKey('live-api-key'),
      apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => {});
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: new USDMClient(),
    });
  });

  afterEach(() => {
    stream.stop();
    vi.restoreAllMocks();
  });

  const placeEntry = (type: 'STOP_MARKET' | 'LIMIT', protectionMode: 'OCO' | 'INDEPENDENT') =>
    caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type, quantity: String(ENTRY_QUANTITY),
      referencePrice: fakeFuturesAccount.MARK_PRICE, stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT), protectionMode,
      ...(type === 'LIMIT' ? { price: String(LIMIT_PRICE) } : { stopPrice: String(TRIGGER_PRICE) }),
    });

  const holdUnprotectedPosition = async (side: Side): Promise<string> => {
    fakeFuturesAccount.hold(side === 'LONG' ? HELD_QUANTITY : -HELD_QUANTITY, fakeFuturesAccount.MARK_PRICE);
    const id = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id, userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side, entryPrice: String(fakeFuturesAccount.MARK_PRICE),
      quantity: String(HELD_QUANTITY), openedAt: new Date(), status: 'open', entryOrderType: 'MARKET', marketType: 'FUTURES', leverage: 10,
    });
    return id;
  };

  const triggeredReport = (): FuturesAlgoOrderUpdate => {
    const algoId = fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);
    return {
      e: 'ALGO_UPDATE',
      E: EXCHANGE_TIME,
      T: EXCHANGE_TIME,
      o: {
        aid: Number(algoId), caid: `client-${algoId}`, at: 'CONDITIONAL', s: SYMBOL, S: 'BUY', o: 'STOP_MARKET', ps: 'BOTH', f: 'GTC',
        q: String(ENTRY_QUANTITY), X: 'TRIGGERED', ai: fakeFuturesAccount.lastOrderId(), ap: '0', aq: String(ENTRY_QUANTITY),
        tp: String(TRIGGER_PRICE), p: '0', wt: 'CONTRACT_PRICE', R: false, cp: false, pP: false,
      },
    } as FuturesAlgoOrderUpdate;
  };

  const handleTrigger = (report: FuturesAlgoOrderUpdate): Promise<void> => handleAlgoOrderUpdate(stream, wallet.id, report);

  const readRows = () => getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));

  const expectOneOpenRow = async (quantity: number) => {
    const [row, ...others] = await readRows();
    expect(others).toHaveLength(0);
    expect(row).toMatchObject({ status: 'open', side: 'LONG' });
    expect(parseFloat(row!.quantity)).toBeCloseTo(quantity, 8);
    return row!;
  };

  const expectOneStopAndOneTargetSubmitted = (): void => {
    expect(fakeFuturesAccount.workingProtection()).toEqual(ONE_STOP_AND_ONE_TARGET);
  };

  const holdQuery = (isHeld: (text: string) => boolean) => {
    const pool = getTestDatabase().$client;
    const runQuery = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const reached = createDeferred();
    const released = createDeferred();
    let held = false;
    vi.spyOn(pool, 'query').mockImplementation((async (...args: unknown[]) => {
      const text = (args[0] as { text?: string }).text ?? '';
      if (!held && isHeld(text)) {
        held = true;
        reached.resolve();
        await released.promise;
      }
      return runQuery(...args);
    }) as never);
    return { reached: reached.promise, release: released.resolve };
  };

  const nextRequestForThePositionLock = (): Promise<void> => {
    const requested = createDeferred();
    const withPyramidLock = stream.withPyramidLock.bind(stream);
    vi.spyOn(stream, 'withPyramidLock').mockImplementationOnce((walletId, symbol, work) => {
      const running = withPyramidLock(walletId, symbol, work);
      requested.resolve();
      return running;
    });
    return requested.promise;
  };

  const reportOfTheLimitFill = (): (() => Promise<void>) => {
    const report = fakeFuturesAccount.fill(fakeFuturesAccount.lastOrderId(), ENTRY_QUANTITY, LIMIT_PRICE);
    return () => handleOrderUpdate(stream, wallet.id, report);
  };

  const reportOfTheTrigger = (): (() => Promise<void>) => {
    const report = triggeredReport();
    return () => handleTrigger(report);
  };

  const closeThePositionDuringTheNextRead = (executionToClose: () => string, read: 'answers' | 'fails', quantityLeft = ENTRY_QUANTITY): void => {
    const readPositions = fakeFuturesAccount.Client.prototype.getPositionsV3;
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockImplementationOnce(async function readAfterTheClose(this: InstanceType<typeof fakeFuturesAccount.Client>) {
      fakeFuturesAccount.hold(quantityLeft, fakeFuturesAccount.MARK_PRICE);
      await getTestDatabase().update(tradeExecutions).set({ status: 'closed', closedAt: new Date() }).where(eq(tradeExecutions.id, executionToClose()));
      if (read === 'fails') throw new Error('exchange unavailable');
      return readPositions.call(this);
    });
  };

  const handleTheTriggerWhileAnotherHandlerHasReadThePendingRow = async (): Promise<void> => {
    const report = triggeredReport();
    let selectsOfExecutions = 0;
    const secondRead = holdQuery((text) => {
      if (text.startsWith('select') && text.includes('from "trade_executions"')) selectsOfExecutions += 1;
      return selectsOfExecutions === 2;
    });
    const slowHandler = handleTrigger(report);
    await secondRead.reached;
    const queuedBehindTheSlowHandler = nextRequestForThePositionLock();
    const fastHandler = handleTrigger(report);
    await Promise.race([fastHandler, queuedBehindTheSlowHandler]);
    secondRead.release();
    await Promise.all([slowHandler, fastHandler]);
  };

  describe('a conditional entry alone', () => {
    it('keeps its row, with one stop and one target, when a second handler had already read it as pending', async () => {
      await placeEntry('STOP_MARKET', 'OCO');
      const [pending] = await readRows();

      await handleTheTriggerWhileAnotherHandlerHasReadThePendingRow();

      expect((await expectOneOpenRow(ENTRY_QUANTITY)).id).toBe(pending!.id);
      expectOneStopAndOneTargetSubmitted();
    });

    it.each(DELAYS_BETWEEN_THE_REPORTS_MS)('keeps its row, with one stop and one target, when the second handler starts %d ms later', async (delay) => {
      await placeEntry('STOP_MARKET', 'OCO');
      const report = triggeredReport();

      const first = handleTrigger(report);
      await new Promise((resolve) => setTimeout(resolve, delay));
      await Promise.all([first, handleTrigger(report)]);

      const row = await expectOneOpenRow(ENTRY_QUANTITY);
      expectOneStopAndOneTargetSubmitted();
      expect([row.stopLossAlgoId, row.takeProfitAlgoId]).toEqual(fakeFuturesAccount.workingAlgoIds());
    });

    it('stays open when a rejection handler had read it as pending before it opened', async () => {
      await placeEntry('STOP_MARKET', 'OCO');
      const report = triggeredReport();
      const cancellation = holdQuery((text) => text.startsWith('update "trade_executions"') && text.includes('"pnl_percent"'));
      const rejection = handleConditionalOrderReject(stream, wallet.id, {
        e: 'CONDITIONAL_ORDER_TRIGGER_REJECT', E: EXCHANGE_TIME, T: EXCHANGE_TIME, or: { s: SYMBOL, i: report.o.aid, r: 'rejected' },
      } as FuturesConditionalOrderReject);
      await cancellation.reached;

      await handleTrigger(report);
      cancellation.release();
      await rejection;

      await expectOneOpenRow(ENTRY_QUANTITY);
      expectOneStopAndOneTargetSubmitted();
    });
  });

  describe('a conditional add to an open position', () => {
    it.each(DELAYS_BETWEEN_THE_REPORTS_MS)('is counted once, with one stop and one target of its own, when the second handler starts %d ms later', async (delay) => {
      const positionId = await holdUnprotectedPosition('LONG');
      await placeEntry('STOP_MARKET', 'INDEPENDENT');
      const report = triggeredReport();

      const first = handleTrigger(report);
      await new Promise((resolve) => setTimeout(resolve, delay));
      await Promise.all([first, handleTrigger(report)]);

      expect((await expectOneOpenRow(HELD_QUANTITY + ENTRY_QUANTITY)).id).toBe(positionId);
      expectOneStopAndOneTargetSubmitted();
    });
  });

  it('adds neither size, fee nor protection when the pending row of a LIMIT add is cancelled before the merge writes', async () => {
    await holdUnprotectedPosition('LONG');
    await placeEntry('LIMIT', 'INDEPENDENT');
    const [pending] = (await readRows()).filter((row) => row.status === 'pending');
    const report = fakeFuturesAccount.fill(fakeFuturesAccount.lastOrderId(), ENTRY_QUANTITY, LIMIT_PRICE);
    const exchangeRead = createDeferred();
    const cancelled = createDeferred();
    const readPositions = fakeFuturesAccount.Client.prototype.getPositionsV3;
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockImplementationOnce(async function readBeforeTheCancel(this: InstanceType<typeof fakeFuturesAccount.Client>) {
      const positions = await readPositions.call(this);
      exchangeRead.resolve();
      await cancelled.promise;
      return positions;
    });

    const fill = handleOrderUpdate(stream, wallet.id, report);
    await exchangeRead.promise;
    await getTestDatabase().update(tradeExecutions).set({ status: 'cancelled' }).where(eq(tradeExecutions.id, pending!.id));
    cancelled.resolve();
    await fill;

    const [position] = (await readRows()).filter((row) => row.status === 'open');
    expect(parseFloat(position!.quantity)).toBe(HELD_QUANTITY);
    expect(position!.entryFee).toBeNull();
    expect(fakeFuturesAccount.algoOrdersSubmitted()).toBe(0);
  });

  describe.each(['LIMIT', 'STOP_MARKET'] as const)('a %s add whose position closes while the exchange is read', (type) => {
    it.each([
      ['OCO', 'answers'],
      ['OCO', 'fails'],
      ['INDEPENDENT', 'answers'],
      ['INDEPENDENT', 'fails'],
    ] as const)('opens as a position of its own, with one stop and one target, when the mode is %s and the read %s', async (protectionMode, read) => {
      const closingId = await holdUnprotectedPosition('LONG');
      await placeEntry(type, protectionMode);
      const [pending] = (await readRows()).filter((row) => row.status === 'pending');
      const handleReport = type === 'LIMIT' ? reportOfTheLimitFill() : reportOfTheTrigger();
      closeThePositionDuringTheNextRead(() => closingId, read);

      await handleReport();

      const [opened, ...others] = (await readRows()).filter((row) => row.id !== closingId);
      expect(others).toHaveLength(0);
      expect(opened).toMatchObject({ id: pending!.id, status: 'open', side: 'LONG' });
      expect(parseFloat(opened!.quantity)).toBe(ENTRY_QUANTITY);
      expectOneStopAndOneTargetSubmitted();
    });

    it('opens as a position of its own beside another entry of the same side that stays open', async () => {
      const heldIds = [await holdUnprotectedPosition('LONG'), await holdUnprotectedPosition('LONG')];
      await placeEntry(type, 'OCO');
      const [pending] = (await readRows()).filter((row) => row.status === 'pending');
      const handleReport = type === 'LIMIT' ? reportOfTheLimitFill() : reportOfTheTrigger();
      const merges = vi.spyOn(stream, 'mergeIntoExistingPosition');
      const syncs = vi.spyOn(stream, 'syncPositionFromExchange');
      const positionOfTheAdd = (): string => merges.mock.calls[0]?.[0].executionId ?? syncs.mock.calls[0]![2];
      closeThePositionDuringTheNextRead(positionOfTheAdd, 'answers', HELD_QUANTITY + ENTRY_QUANTITY);

      await handleReport();

      const stayingId = heldIds.find((id) => id !== positionOfTheAdd());
      const open = (await readRows()).filter((row) => row.status === 'open');
      expect(new Map(open.map((row) => [row.id, parseFloat(row.quantity)]))).toEqual(new Map([[stayingId, HELD_QUANTITY], [pending!.id, ENTRY_QUANTITY]]));
      expectOneStopAndOneTargetSubmitted();
    });
  });

  it('protects the entry and lets the next report through when the exchange never answers a read', async () => {
    await placeEntry('STOP_MARKET', 'OCO');
    const report = triggeredReport();
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockReturnValue(new Promise(() => {}));

    await Promise.all([handleTrigger(report), handleTrigger(report)]);

    await expectOneOpenRow(ENTRY_QUANTITY);
    expectOneStopAndOneTargetSubmitted();
  });

  it('removes the pending row once and leaves the opposite position alone when a conditional reduce is reported twice', async () => {
    const positionId = await holdUnprotectedPosition('SHORT');
    await placeEntry('STOP_MARKET', 'INDEPENDENT');
    const report = triggeredReport();

    await Promise.all([handleTrigger(report), handleTrigger(report)]);

    expect((await readRows()).map((row) => [row.id, row.status, row.side])).toEqual([[positionId, 'open', 'SHORT']]);
    expect(fakeFuturesAccount.algoOrdersSubmitted()).toBe(1);
  });

  it.each(DELAYS_BETWEEN_THE_REPORTS_MS)('opens a LIMIT entry once when the same fill is handled again %d ms later', async (delay) => {
    await placeEntry('LIMIT', 'OCO');
    const report = fakeFuturesAccount.fill(fakeFuturesAccount.lastOrderId(), ENTRY_QUANTITY, LIMIT_PRICE);

    const first = handleOrderUpdate(stream, wallet.id, report);
    await new Promise((resolve) => setTimeout(resolve, delay));
    await Promise.all([first, handleOrderUpdate(stream, wallet.id, report)]);

    await expectOneOpenRow(ENTRY_QUANTITY);
    expectOneStopAndOneTargetSubmitted();
  });
});
