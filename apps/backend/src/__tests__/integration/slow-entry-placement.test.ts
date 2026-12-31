import { USDMClient, type WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const resizeRuns: Array<Promise<unknown>> = [];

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
      return typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

vi.mock('../../services/user-stream/debounced-sltp-update', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/user-stream/debounced-sltp-update')>();
  return {
    ...original,
    executeDebouncedSlTpUpdate: (...resize: Parameters<typeof original.executeDebouncedSlTpUpdate>) => {
      const run = original.executeDebouncedSlTpUpdate(...resize);
      resizeRuns.push(run);
      return run;
    },
  };
});

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { SIZE_INCREASE_COALESCE_MS } from '../../services/user-stream/debounced-sltp-update';
import { runEntryPlacement } from '../../services/user-stream/entry-placement';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const SYMBOL = 'BTCUSDT';
const LIMIT_PRICE = 49_800;
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 52_000;
const ORDER_QUANTITY = 0.01;
const FIRST_PART = 0.003;
const SECOND_PART = 0.002;
const GROWN_QUANTITY = 0.005;
const OWNER_CLIENT_ID = 'web_placed-by-hand';
const AFTER_THE_RESIZE_TIMER_MS = SIZE_INCREASE_COALESCE_MS + 50;

const stopAndTargetFor = (quantity: number) => [
  ['STOP_MARKET', STOP_LOSS, quantity],
  ['TAKE_PROFIT_MARKET', TAKE_PROFIT, quantity],
];

const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const afterTheResizeTimer = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, AFTER_THE_RESIZE_TIMER_MS));

describe('a resize asked for while the entry still places its stop and target', () => {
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
    resizeRuns.length = 0;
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
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: new USDMClient(),
    });
  });

  afterEach(() => {
    stream.stop();
    vi.restoreAllMocks();
  });

  const placeProtectedLimitOrder = async (): Promise<string> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'LIMIT', quantity: String(ORDER_QUANTITY),
      price: String(LIMIT_PRICE), referencePrice: fakeFuturesAccount.MARK_PRICE, stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT), protectionMode: 'OCO',
    });
    return fakeFuturesAccount.lastOrderId();
  };

  const reportFill = (orderId: string, quantity: number): Promise<void> =>
    handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, quantity, LIMIT_PRICE));

  const onlyOpenExecution = async () => {
    const executions = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.status, 'open'));
    expect(executions).toHaveLength(1);
    return executions[0]!;
  };

  const holdFirstSubmission = (): { requested: Promise<void>; release: () => void } => {
    const requested = createDeferred();
    const released = createDeferred();
    let submissions = 0;
    fakeFuturesAccount.beforeEachAlgoSubmission(async () => {
      submissions += 1;
      if (submissions > 1) return;
      requested.resolve();
      await released.promise;
    });
    return { requested: requested.promise, release: released.resolve };
  };

  const letTheLockRunOut = (): void => {
    vi.spyOn(stream, 'withPyramidLock').mockImplementation((_walletId, _symbol, work) => work());
  };

  const submitProtection = async (quantity: number, clientAlgoId?: string): Promise<string[]> => {
    const account = new fakeFuturesAccount.Client();
    const order = { symbol: SYMBOL, side: 'SELL' as const, quantity: String(quantity), reduceOnly: 'true', clientAlgoId };
    const stop = await account.submitNewAlgoOrder({ ...order, type: 'STOP_MARKET', triggerPrice: String(STOP_LOSS) });
    const target = await account.submitNewAlgoOrder({ ...order, type: 'TAKE_PROFIT_MARKET', triggerPrice: String(TAKE_PROFIT) });
    return [String(stop.algoId), String(target.algoId)];
  };

  const holdPositionWithoutLinks = async (quantity: number): Promise<string> => {
    fakeFuturesAccount.hold(quantity, LIMIT_PRICE);
    const executionId = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id: executionId, userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: String(LIMIT_PRICE), quantity: String(quantity),
      openedAt: new Date(), status: 'open', entryOrderType: 'LIMIT', marketType: 'FUTURES', leverage: 10, stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT),
    });
    return executionId;
  };

  const resizeRan = async (): Promise<void> => {
    await vi.waitFor(() => expect(resizeRuns.length).toBeGreaterThan(0), { timeout: 5_000 });
    await Promise.all(resizeRuns);
  };

  const linkedIds = async (): Promise<Array<string | null>> => {
    const execution = await onlyOpenExecution();
    return [execution.stopLossAlgoId, execution.takeProfitAlgoId];
  };

  it('leaves one stop and one target for the whole position when the lock runs out before the placement ends', async () => {
    const orderId = await placeProtectedLimitOrder();
    const firstSubmission = holdFirstSubmission();
    const firstPart = reportFill(orderId, FIRST_PART);
    await firstSubmission.requested;
    letTheLockRunOut();

    await reportFill(orderId, SECOND_PART);
    await afterTheResizeTimer();
    await Promise.all(resizeRuns);
    firstSubmission.release();
    await firstPart;
    await resizeRan();

    expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(FIRST_PART + SECOND_PART));
    expect(await linkedIds()).toEqual(fakeFuturesAccount.workingAlgoIds());
  });

  it('leaves the position lock free for the next fill while it waits for the placement', async () => {
    const executionId = await holdPositionWithoutLinks(GROWN_QUANTITY);
    const placed = createDeferred();
    const placement = runEntryPlacement(executionId, () => placed.promise);
    stream.scheduleDebouncedSlTpUpdate(executionId, wallet.id, SYMBOL, { sizeIncreased: true });
    await afterTheResizeTimer();

    const nextFill = vi.fn(async () => undefined);
    const handled = stream.withPyramidLock(wallet.id, SYMBOL, nextFill);
    const startedAtOnce = nextFill.mock.calls.length > 0;
    placed.resolve();
    await Promise.all([placement, handled]);
    await resizeRan();

    expect(startedAtOnce).toBe(true);
  });

  it('replaces the orders the app left on the exchange without a link', async () => {
    const executionId = await holdPositionWithoutLinks(GROWN_QUANTITY);
    await submitProtection(FIRST_PART);

    stream.scheduleDebouncedSlTpUpdate(executionId, wallet.id, SYMBOL, { sizeIncreased: true });
    await resizeRan();

    expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(GROWN_QUANTITY));
    expect(await linkedIds()).toEqual(fakeFuturesAccount.workingAlgoIds());
  });

  it('does not touch orders at the same prices that the owner placed by hand', async () => {
    const executionId = await holdPositionWithoutLinks(GROWN_QUANTITY);
    const placedByHand = await submitProtection(FIRST_PART, OWNER_CLIENT_ID);

    stream.scheduleDebouncedSlTpUpdate(executionId, wallet.id, SYMBOL, { sizeIncreased: true });
    await resizeRan();

    expect(fakeFuturesAccount.workingAlgoIds()).toEqual([...placedByHand, ...(await linkedIds())]);
  });

  it('places nothing while the open orders cannot be read', async () => {
    const executionId = await holdPositionWithoutLinks(GROWN_QUANTITY);
    await submitProtection(FIRST_PART);
    const read = vi.spyOn(fakeFuturesAccount.Client.prototype, 'getOpenAlgoOrders').mockRejectedValue({ code: -1000, message: 'An unknown error occurred.' });

    stream.scheduleDebouncedSlTpUpdate(executionId, wallet.id, SYMBOL, { sizeIncreased: true });
    await vi.waitFor(() => expect(read).toHaveBeenCalled(), { timeout: 5_000 });
    await afterTheResizeTimer();
    await Promise.all(resizeRuns);

    expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(FIRST_PART));
  });

  it('leaves no order when a market entry is closed while its stop and target are placed', async () => {
    const firstSubmission = holdFirstSubmission();
    const entering = caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'MARKET', quantity: String(ORDER_QUANTITY),
      referencePrice: fakeFuturesAccount.MARK_PRICE, stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT), protectionMode: 'OCO',
    });
    await firstSubmission.requested;
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.status, 'open'));
    firstSubmission.release();
    await entering;

    expect(fakeFuturesAccount.algoOrdersSubmitted()).toBe(2);
    expect(fakeFuturesAccount.workingProtection()).toEqual([]);
  });

  it('cancels the late orders of a placement that ends after others took their place', async () => {
    const orderId = await placeProtectedLimitOrder();
    const firstSubmission = holdFirstSubmission();
    const firstPart = reportFill(orderId, FIRST_PART);
    await firstSubmission.requested;
    const [stopLossAlgoId, takeProfitAlgoId] = await submitProtection(GROWN_QUANTITY);
    await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId, takeProfitAlgoId }).where(eq(tradeExecutions.status, 'open'));

    firstSubmission.release();
    await firstPart;

    expect(fakeFuturesAccount.workingProtection()).toEqual(stopAndTargetFor(GROWN_QUANTITY));
    expect(await linkedIds()).toEqual([stopLossAlgoId, takeProfitAlgoId]);
  });
});
