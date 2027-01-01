import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const HALF_QUANTITY = '0.004';
const ENTRY_PRICE = '50000';
const STOP_PRICE = '48000';
const TARGET_PRICE = '54000';
const ENTRY_TRIGGER_PRICE = '51000';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => api.apiClient),
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({
    getSymbolFilters: vi.fn().mockResolvedValue(new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]])),
  })),
}));

const submitToTheFake = api.apiClient.submitNewOrder;

const openOrderIds = async (): Promise<string[]> => [
  ...exchange.openRegularOrderIds(),
  ...(await exchange.client.getOpenAlgoOrders(SYMBOL)).map((order) => order.algoId),
];

const placeProtection = () => ({
  stop: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true }),
  target: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: TARGET_PRICE, quantity: QUANTITY, reduceOnly: true }),
});

const CLOSE = { side: 'SELL', quantity: QUANTITY, reduceOnly: true };
const OPEN_THE_OTHER_SIDE = { side: 'SELL', quantity: QUANTITY, reduceOnly: false };

const afterTheClose = (react: () => Promise<void> | void, answer: { status?: string; executedQty?: string } = {}): void => {
  vi.spyOn(api.apiClient, 'submitNewOrder').mockImplementation(async (params) => {
    const result = await submitToTheFake(params);
    if (params.reduceOnly !== 'true') return result;
    await react();
    return { ...result, ...answer } as typeof result;
  });
};

const letTheCloseOrderRead = (...answers: Array<{ status: string; executedQty: string } | Error>) => {
  let next = 0;
  return vi.spyOn(api.apiClient, 'getOrder').mockImplementation(async () => {
    const answer = answers[Math.min(next, answers.length - 1)];
    next += 1;
    if (!answer || answer instanceof Error) throw answer;
    return answer as never;
  });
};

describe('reversing a live futures position', () => {
  const openLivePosition = async () => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    const protection = placeProtection();
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      quantity: QUANTITY,
      stopLoss: STOP_PRICE,
      stopLossAlgoId: protection.stop,
      takeProfit: TARGET_PRICE,
      takeProfitAlgoId: protection.target,
    });
    api.leaveOnExchange(QUANTITY);
    const caller = createAuthenticatedCaller(user, session);
    return {
      protection: [protection.stop, protection.target],
      executionId: execution.id,
      reverse: () => caller.futuresTrading.reversePosition({ walletId: wallet.id, symbol: SYMBOL }),
    };
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cancels the orders the app placed and leaves the ones placed by hand', async () => {
    const { reverse } = await openLivePosition();
    api.placeRegularOrder({ issuedBy: 'app' });
    const byHand = [
      api.placeRegularOrder({ issuedBy: 'hand' }),
      api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: '47000', quantity: QUANTITY, reduceOnly: true }, 'hand'),
    ];

    await expect(reverse()).resolves.toMatchObject({ success: true, newSide: 'SHORT' });

    expect(await openOrderIds()).toEqual(byHand);
    expect(api.marketOrdersReceived()).toEqual([CLOSE, OPEN_THE_OTHER_SIDE]);
  });

  it('keeps the stop on the exchange until the close is filled and opens the new side without any old order of the app', async () => {
    const { reverse, protection } = await openLivePosition();
    const ordersOnTheBookAtEachSubmit: string[][] = [];
    vi.spyOn(api.apiClient, 'submitNewOrder').mockImplementation(async (params) => {
      ordersOnTheBookAtEachSubmit.push(await openOrderIds());
      return submitToTheFake(params);
    });

    await reverse();

    expect(ordersOnTheBookAtEachSubmit).toEqual([protection, []]);
  });

  it('keeps every order when the exchange refuses the close', async () => {
    const { reverse, protection } = await openLivePosition();
    const restingEntry = api.placeRegularOrder({ issuedBy: 'app' });
    api.refuseMarketOrders(Object.assign(new Error('ReduceOnly Order is rejected.'), { code: -2022 }));

    await expect(reverse()).rejects.toThrow();

    expect(await openOrderIds()).toEqual([restingEntry, ...protection]);
    expect(api.marketOrdersReceived()).toEqual([]);
  });

  it('opens nothing, cancels nothing and leaves the trade open when only part of the position was closed', async () => {
    const { reverse, protection, executionId } = await openLivePosition();
    afterTheClose(() => api.leaveOnExchange('0.006'), { status: 'EXPIRED', executedQty: HALF_QUANTITY });

    await expect(reverse()).rejects.toThrow('Only 0.004 of 0.01 was closed, so the position was not reversed.');

    expect(await openOrderIds()).toEqual(protection);
    expect(api.marketOrdersReceived()).toEqual([CLOSE]);
    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
    expect(row).toMatchObject({ status: 'open', stopLossAlgoId: protection[0], takeProfitAlgoId: protection[1] });
    expect(row?.exitPrice).toBeNull();
    expect(row?.closedAt).toBeNull();
  });

  it('waits for the final state of a close answered as NEW, past a failed read, before it reverses', async () => {
    const { reverse } = await openLivePosition();
    afterTheClose(() => undefined, { status: 'NEW', executedQty: '0' });
    letTheCloseOrderRead({ status: 'NEW', executedQty: '0' }, new Error('socket hang up'), { status: 'FILLED', executedQty: QUANTITY });

    await expect(reverse()).resolves.toMatchObject({ success: true });

    expect(await openOrderIds()).toEqual([]);
    expect(api.marketOrdersReceived()).toEqual([CLOSE, OPEN_THE_OTHER_SIDE]);
  });

  it('opens nothing and cancels nothing when the final state of the close cannot be known', async () => {
    const { reverse, protection } = await openLivePosition();
    afterTheClose(() => undefined, { status: 'NEW', executedQty: '0' });
    letTheCloseOrderRead({ status: 'NEW', executedQty: '0' });

    await expect(reverse()).rejects.toThrow('The close could not be confirmed, so the position was not reversed.');

    expect(await openOrderIds()).toEqual(protection);
    expect(api.marketOrdersReceived()).toEqual([CLOSE]);
  });

  it('opens nothing when an old order of the app cannot be cancelled', async () => {
    const { reverse } = await openLivePosition();
    exchange.rejectCancels(new Error('Cancel rejected by the exchange'));

    await expect(reverse()).rejects.toThrow(/^Position closed \(orderId \d+\) but reopen failed: .*Cancel rejected by the exchange/);

    expect(api.marketOrdersReceived()).toEqual([CLOSE]);
  });

  it('opens nothing when the open orders cannot be read after the close', async () => {
    const { reverse } = await openLivePosition();
    afterTheClose(() => api.failOpenOrderReads(new Error('Open orders not readable')));

    await expect(reverse()).rejects.toThrow(/reopen failed: .*Open orders not readable/);

    expect(api.marketOrdersReceived()).toEqual([CLOSE]);
  });

  it('opens nothing when an old entry of the app triggers between the close and the cancels', async () => {
    const { reverse } = await openLivePosition();
    const restingEntry = api.placeAlgoOrder({ symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', triggerPrice: ENTRY_TRIGGER_PRICE, quantity: QUANTITY });
    afterTheClose(async () => {
      await api.fireAlgoOrder(restingEntry, QUANTITY);
      api.leaveOnExchange(QUANTITY);
    });

    await expect(reverse()).rejects.toThrow('The symbol still has a position on the exchange');

    expect(api.marketOrdersReceived()).toEqual([CLOSE]);
    expect(await openOrderIds()).toEqual([]);
  });

  it('opens the full new side when the old stop triggers between the close and the cancels', async () => {
    const { reverse, protection } = await openLivePosition();
    afterTheClose(() => api.fireAlgoOrder(protection[0] ?? '', '0'));

    await expect(reverse()).resolves.toMatchObject({ success: true });

    expect(api.marketOrdersReceived()).toEqual([CLOSE, OPEN_THE_OTHER_SIDE]);
    expect(await openOrderIds()).toEqual([]);
  });

  it('refuses a second reverse while the first one runs', async () => {
    const { reverse } = await openLivePosition();

    const firstPositionRead = api.holdNextPositionRead();
    const first = reverse();
    await firstPositionRead.reached;

    await expect(reverse()).rejects.toMatchObject({ code: 'CONFLICT' });
    firstPositionRead.release();
    await expect(first).resolves.toMatchObject({ success: true });

    expect(api.marketOrdersReceived()).toEqual([CLOSE, OPEN_THE_OTHER_SIDE]);
  });
});
