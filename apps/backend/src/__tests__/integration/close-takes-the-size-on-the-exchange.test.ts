import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { LOCKED_READ_LIMIT_MS } from '../../services/binance/bounded-exchange-call';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const EXIT_PRICE = '50000';
const ENTRY_PRICE = '49000';
const AVERAGE_PRICE_ON_EXCHANGE = '48500';
const STOP_PRICE = '47000';
const READ_FAILURE = 'Exchange did not answer';
const REFUSAL = 'Margin is insufficient.';
const REDUCE_ONLY_REJECTED_CODE = -2022;
const FLAT = '0';
const SIZE_FINER_THAN_THE_STEP = '0.0075';
const FIRST_OPENED_AT = Date.UTC(2026, 0, 1);

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: EXIT_PRICE, leverage: 1 });

const symbolFilters = vi.hoisted(
  () => new Map([['BTCUSDT', { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
);

const answerWithTheFilters = async () => symbolFilters;
const filters: { read: () => Promise<typeof symbolFilters> } = { read: answerWithTheFilters };

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({ getSymbolFilters: () => filters.read() }),
}));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../exchange', async (importOriginal) => {
  const futures = await import('../../services/binance/binance-futures-client');
  return {
    ...(await importOriginal<typeof import('../../exchange')>()),
    getFuturesClient: () => ({
      ...exchange.client,
      getPosition: (symbol: string) => futures.getPosition(api.apiClient, symbol),
      submitOrder: (params: Parameters<typeof futures.submitFuturesOrder>[1]) => futures.submitFuturesOrder(api.apiClient, params),
    }),
  };
});

interface OpenEntries {
  caller: TestCaller;
  walletId: string;
  ids: string[];
}

type CloseRoute = 'trading.closeTradeExecution' | 'futuresTrading.closePosition' | 'futuresTrading.closePositionAndCancelOrders';

const closeThrough: Record<CloseRoute, (entries: OpenEntries) => Promise<unknown>> = {
  'trading.closeTradeExecution': ({ caller, ids }) => caller.trading.closeTradeExecution({ id: ids[0]! }),
  'futuresTrading.closePosition': ({ caller, walletId }) => caller.futuresTrading.closePosition({ walletId, symbol: SYMBOL }),
  'futuresTrading.closePositionAndCancelOrders': ({ caller, walletId }) =>
    caller.futuresTrading.closePositionAndCancelOrders({ walletId, symbol: SYMBOL }),
};

const ROUTES = Object.keys(closeThrough) as CloseRoute[];

const closeEntry = closeThrough['trading.closeTradeExecution'];

interface EntryOptions {
  walletType?: 'live' | 'paper';
  side?: 'LONG' | 'SHORT';
  stopId?: string;
}

const openEntries = async (quantities: string[], { walletType = 'live', side = 'LONG', stopId }: EntryOptions = {}): Promise<OpenEntries> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType,
    marketType: 'FUTURES',
    ...(walletType === 'paper' ? {} : { apiKey: 'live-key', apiSecret: 'live-secret' }),
  });
  const ids: string[] = [];
  for (const [index, quantity] of quantities.entries()) {
    const entry = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      symbol: SYMBOL,
      side,
      entryPrice: ENTRY_PRICE,
      quantity,
      ...(stopId ? { stopLoss: STOP_PRICE, stopLossAlgoId: stopId } : {}),
    });
    await getTestDatabase().update(tradeExecutions).set({ openedAt: new Date(FIRST_OPENED_AT + index) }).where(eq(tradeExecutions.id, entry.id));
    ids.push(entry.id);
  }
  return { ids, walletId: wallet.id, caller: createAuthenticatedCaller(user, session) };
};

const readEntries = async ({ walletId }: OpenEntries) => {
  const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId)).orderBy(asc(tradeExecutions.openedAt));
  return rows.map((row) => ({
    status: row.status,
    quantity: parseFloat(row.quantity),
    entryPrice: parseFloat(row.entryPrice),
    grossResult: parseFloat(row.pnl ?? '0') + parseFloat(row.fees ?? '0'),
  }));
};

const placeStop = (): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: '0.01', reduceOnly: true });

const stopsOnExchange = async (): Promise<string[]> => (await exchange.client.getOpenAlgoOrders(SYMBOL)).map(({ algoId }) => algoId);

const holdOnExchangeAt = (averagePrice: string): void => {
  const readPositions = api.apiClient.getPositionsV3.bind(api.apiClient);
  vi.spyOn(api.apiClient, 'getPositionsV3').mockImplementation(async (params) =>
    (await readPositions(params)).map((position) => ({ ...position, entryPrice: averagePrice })),
  );
};

describe('manual close of a futures position whose size in the app differs from the exchange', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
    filters.read = answerWithTheFilters;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('closes the smaller size the exchange holds and books the trade at it', async () => {
    const entries = await openEntries(['0.01']);
    api.leaveOnExchange('0.007');

    await closeEntry(entries);

    expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: '0.007', reduceOnly: true }]);
    const [row] = await readEntries(entries);
    expect(row).toMatchObject({ status: 'closed', quantity: 0.007, entryPrice: parseFloat(ENTRY_PRICE) });
    expect(row?.grossResult).toBeCloseTo((50000 - 49000) * 0.007, 6);
  });

  it('closes the bigger size the exchange holds and books it at the average price of the exchange', async () => {
    const entries = await openEntries(['0.01', '0.02']);
    api.leaveOnExchange('0.06');
    holdOnExchangeAt(AVERAGE_PRICE_ON_EXCHANGE);

    await closeEntry(entries);

    expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: '0.06', reduceOnly: true }]);
    const rows = await readEntries(entries);
    expect(rows).toMatchObject([
      { status: 'closed', quantity: 0.02, entryPrice: parseFloat(AVERAGE_PRICE_ON_EXCHANGE) },
      { status: 'closed', quantity: 0.04, entryPrice: parseFloat(AVERAGE_PRICE_ON_EXCHANGE) },
    ]);
    expect(rows.reduce((sum, { grossResult }) => sum + grossResult, 0)).toBeCloseTo((50000 - 48500) * 0.06, 6);
  });

  it('books the bigger size at the stored entry price when the exchange gives no price', async () => {
    const entries = await openEntries(['0.01']);
    api.leaveOnExchange('0.015');
    holdOnExchangeAt(FLAT);

    await closeEntry(entries);

    expect(await readEntries(entries)).toMatchObject([{ status: 'closed', quantity: 0.015, entryPrice: parseFloat(ENTRY_PRICE) }]);
  });

  it('closes a short by the size the exchange holds', async () => {
    const entries = await openEntries(['0.01'], { side: 'SHORT' });
    api.leaveOnExchange('-0.007');

    await closeEntry(entries);

    expect(api.marketOrdersReceived()).toEqual([{ side: 'BUY', quantity: '0.007', reduceOnly: true }]);
    expect(await readEntries(entries)).toMatchObject([{ status: 'closed', quantity: 0.007 }]);
  });

  it('shares the closed size among the entries of the side, and the one opened last takes the remainder', async () => {
    const entries = await openEntries(['0.01', '0.01', '0.01']);
    api.leaveOnExchange('0.02');

    await closeEntry(entries);

    expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: '0.02', reduceOnly: true }]);
    expect(await readEntries(entries)).toMatchObject([
      { status: 'closed', quantity: 0.00666667 },
      { status: 'closed', quantity: 0.00666667 },
      { status: 'closed', quantity: 0.00666666 },
    ]);
  });

  it('keeps the quantity and the entry price of each entry when they add up to the size on the exchange', async () => {
    const entries = await openEntries(['0.1', '0.2']);
    api.leaveOnExchange('0.3');
    holdOnExchangeAt(AVERAGE_PRICE_ON_EXCHANGE);

    await closeEntry(entries);

    expect(await readEntries(entries)).toMatchObject([
      { status: 'closed', quantity: 0.1, entryPrice: parseFloat(ENTRY_PRICE) },
      { status: 'closed', quantity: 0.2, entryPrice: parseFloat(ENTRY_PRICE) },
    ]);
  });

  it.each(ROUTES)('%s reads the position once more when the first read fails, and closes', async (route) => {
    const entries = await openEntries(['0.01']);
    api.leaveOnExchange('0.007');
    vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValueOnce(new Error(READ_FAILURE));

    await closeThrough[route](entries);

    expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: '0.007', reduceOnly: true }]);
  });

  it.each(ROUTES)('%s closes the exact size on the exchange when the step size cannot be read', async (route) => {
    const entries = await openEntries([SIZE_FINER_THAN_THE_STEP]);
    api.leaveOnExchange(SIZE_FINER_THAN_THE_STEP);
    filters.read = async () => { throw new Error(READ_FAILURE); };

    await closeThrough[route](entries);

    expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: SIZE_FINER_THAN_THE_STEP, reduceOnly: true }]);
  });

  it.each(ROUTES)('%s stops waiting for a step size that never comes, and closes the exact size on the exchange', async (route) => {
    const entries = await openEntries([SIZE_FINER_THAN_THE_STEP]);
    api.leaveOnExchange(SIZE_FINER_THAN_THE_STEP);
    const stepSizeAsked = new Promise<void>((resolve) => {
      filters.read = () => {
        resolve();
        return new Promise<never>(() => undefined);
      };
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    try {
      const closing = closeThrough[route](entries);
      await stepSizeAsked;
      await vi.advanceTimersByTimeAsync(LOCKED_READ_LIMIT_MS - 1);
      expect(api.marketOrdersReceived()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      await closing;
    } finally {
      vi.useRealTimers();
    }

    expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: SIZE_FINER_THAN_THE_STEP, reduceOnly: true }]);
  });

  it.each(ROUTES)('%s sends nothing and leaves the trade and its stop alone when the position cannot be read twice', async (route) => {
    const stopId = placeStop();
    const entries = await openEntries(['0.01'], { stopId });
    api.leaveOnExchange('0.01');
    const reads = vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValue(new Error(READ_FAILURE));

    await expect(closeThrough[route](entries)).rejects.toThrow(READ_FAILURE);

    expect(reads).toHaveBeenCalledTimes(2);
    expect(api.marketOrdersReceived()).toEqual([]);
    expect(await stopsOnExchange()).toEqual([stopId]);
    expect(await readEntries(entries)).toMatchObject([{ status: 'open' }]);
  });

  it.each(ROUTES)('%s leaves the stop on the exchange when the close is refused', async (route) => {
    const stopId = placeStop();
    const entries = await openEntries(['0.01'], { stopId });
    api.leaveOnExchange('0.01');
    api.refuseMarketOrders(new Error(REFUSAL));

    await expect(closeThrough[route](entries)).rejects.toThrow(REFUSAL);

    expect(await stopsOnExchange()).toEqual([stopId]);
    expect(await readEntries(entries)).toMatchObject([{ status: 'open' }]);
  });

  it.each<CloseRoute>(['trading.closeTradeExecution', 'futuresTrading.closePositionAndCancelOrders'])(
    '%s cancels the stop only after the exchange took the close',
    async (route) => {
      const stopId = placeStop();
      const entries = await openEntries(['0.01'], { stopId });
      api.leaveOnExchange('0.01');
      const stopsWhenTheCloseArrived: string[][] = [];
      const submit = api.apiClient.submitNewOrder.bind(api.apiClient);
      vi.spyOn(api.apiClient, 'submitNewOrder').mockImplementation(async (params) => {
        stopsWhenTheCloseArrived.push(await stopsOnExchange());
        return submit(params);
      });

      await closeThrough[route](entries);

      expect(stopsWhenTheCloseArrived).toEqual([[stopId]]);
      expect(await stopsOnExchange()).toEqual([]);
    },
  );

  it('sends no order when the exchange no longer holds the position, and books the exit of the exchange', async () => {
    const entries = await openEntries(['0.01']);
    api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.01', realizedPnl: '10', commission: '0.2' });

    await closeEntry(entries);

    expect(api.marketOrdersReceived()).toEqual([]);
    expect(await readEntries(entries)).toMatchObject([{ status: 'closed' }]);
  });

  it('books the exit of the exchange when the position goes away between the read and the order', async () => {
    const entries = await openEntries(['0.01']);
    api.leaveOnExchange('0.01');
    vi.spyOn(api.apiClient, 'submitNewOrder').mockImplementationOnce(async () => {
      api.leaveOnExchange(FLAT);
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.01', realizedPnl: '10', commission: '0.2' });
      throw Object.assign(new Error('ReduceOnly Order is rejected.'), { code: REDUCE_ONLY_REJECTED_CODE });
    });

    await closeEntry(entries);

    expect(await readEntries(entries)).toMatchObject([{ status: 'closed' }]);
  });

  it('keeps closing a paper trade at its own size without reading the exchange', async () => {
    const entries = await openEntries(['0.01'], { walletType: 'paper' });
    const reads = vi.spyOn(api.apiClient, 'getPositionsV3');

    await entries.caller.trading.closeTradeExecution({ id: entries.ids[0]!, exitPrice: EXIT_PRICE });

    expect(reads).not.toHaveBeenCalled();
    expect(api.marketOrdersReceived()).toEqual([]);
    expect(await readEntries(entries)).toMatchObject([{ status: 'closed', quantity: 0.01 }]);
  });
});
