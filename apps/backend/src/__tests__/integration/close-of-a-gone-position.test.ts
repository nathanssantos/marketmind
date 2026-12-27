import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '50000';
const EXIT_PRICE = '50500';
const STOP_PRICE = '49000';
const ENTRY_FEE = '0.2';
const EXIT_FEE = '0.202';
const NET_RESULT = 5 - 0.2 - 0.202;
const REDUCE_ONLY_REJECTED_CODE = -2022;
const REDUCE_ONLY_REJECTED = 'ReduceOnly Order is rejected.';
const NO_OPEN_POSITION = 'Open position for this symbol';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

const rendererSocket = vi.hoisted(() => ({
  emitNotification: vi.fn(),
  emitPositionUpdate: vi.fn(),
  emitOrderUpdate: vi.fn(),
  emitPositionClosed: vi.fn(),
  emitWalletUpdate: vi.fn(),
  emitTradeNotification: vi.fn(),
}));

const symbolFilters = vi.hoisted(
  () => new Map([['BTCUSDT', { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
);

vi.mock('../../services/websocket', () => ({ getWebSocketService: () => rendererSocket }));

vi.mock('../../services/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({ getSymbolFilters: async () => symbolFilters }),
}));

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../exchange', async (importOriginal) => {
  const futures = await import('../../services/binance-futures-client');
  return {
    ...(await importOriginal<typeof import('../../exchange')>()),
    getFuturesClient: () => ({
      ...exchange.client,
      getPosition: (symbol: string) => futures.getPosition(api.apiClient, symbol),
      submitOrder: (params: Parameters<typeof futures.submitFuturesOrder>[1]) => futures.submitFuturesOrder(api.apiClient, params),
    }),
  };
});

const { closeExecutionAndBroadcast } = await import('../../services/wallet-broadcast');

const ALREADY_CLOSED_NOTICE = {
  type: 'info',
  title: 'Position already closed',
  message: 'BTCUSDT: this position was no longer open on the exchange. The app closed the trade with the exit price, fees and result from the exchange.',
  translation: { key: 'positionAlreadyClosed', params: { symbol: SYMBOL } },
};

interface OpenTrade {
  caller: TestCaller;
  walletId: string;
  tradeId: string;
}

type CloseRoute = 'trading.closeTradeExecution' | 'futuresTrading.closePosition' | 'futuresTrading.closePositionAndCancelOrders';

const closeThrough: Record<CloseRoute, (trade: OpenTrade) => Promise<unknown>> = {
  'trading.closeTradeExecution': ({ caller, tradeId }) => caller.trading.closeTradeExecution({ id: tradeId }),
  'futuresTrading.closePosition': ({ caller, walletId }) => caller.futuresTrading.closePosition({ walletId, symbol: SYMBOL }),
  'futuresTrading.closePositionAndCancelOrders': ({ caller, walletId }) =>
    caller.futuresTrading.closePositionAndCancelOrders({ walletId, symbol: SYMBOL }),
};

const ROUTES = Object.keys(closeThrough) as CloseRoute[];

const refusalOf: Record<CloseRoute, string> = {
  'trading.closeTradeExecution': REDUCE_ONLY_REJECTED,
  'futuresTrading.closePosition': NO_OPEN_POSITION,
  'futuresTrading.closePositionAndCancelOrders': NO_OPEN_POSITION,
};

const rejectReduceOnlyOrders = (): void =>
  api.refuseMarketOrders(Object.assign(new Error(REDUCE_ONLY_REJECTED), { code: REDUCE_ONLY_REJECTED_CODE }));

const recordExitOnExchange = (): void =>
  api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: QUANTITY, realizedPnl: '5', commission: EXIT_FEE });

const readTrade = async (tradeId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, tradeId));
  if (!row) throw new Error('Trade not found');
  return row;
};

const openTrade = async (): Promise<OpenTrade & { stopId: string }> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
  const stopId = api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true });
  const trade = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    stopLoss: STOP_PRICE,
    stopLossAlgoId: stopId,
  });
  await getTestDatabase().update(tradeExecutions).set({ entryFee: ENTRY_FEE }).where(eq(tradeExecutions.id, trade.id));
  return { caller: createAuthenticatedCaller(user, session), walletId: wallet.id, tradeId: trade.id, stopId };
};

describe('closing in the app a position that is already gone from the exchange', () => {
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
    vi.clearAllMocks();
    rejectReduceOnlyOrders();
  });

  it.each(ROUTES)('%s closes the trade with the exit of the exchange, cancels its stop and says so once', async (route) => {
    const trade = await openTrade();
    recordExitOnExchange();

    await expect(closeThrough[route](trade)).resolves.toMatchObject({ openExecutions: [], walletId: trade.walletId });

    const row = await readTrade(trade.tradeId);
    expect(row.status).toBe('closed');
    expect(parseFloat(row.exitPrice ?? '0')).toBe(parseFloat(EXIT_PRICE));
    expect(parseFloat(row.exitFee ?? '0')).toBeCloseTo(parseFloat(EXIT_FEE), 8);
    expect(parseFloat(row.entryFee ?? '0')).toBeCloseTo(parseFloat(ENTRY_FEE), 8);
    expect(parseFloat(row.pnl ?? '0')).toBeCloseTo(NET_RESULT, 6);
    expect(await exchange.client.getOpenAlgoOrders(SYMBOL)).toEqual([]);
    expect(api.marketOrdersReceived()).toEqual([]);
    expect(rendererSocket.emitNotification.mock.calls).toEqual([[trade.walletId, ALREADY_CLOSED_NOTICE]]);
  });

  it.each(ROUTES)('%s keeps the error and leaves the trade and its stop alone when the exit cannot be read', async (route) => {
    const trade = await openTrade();

    await expect(closeThrough[route](trade)).rejects.toThrow(refusalOf[route]);

    const row = await readTrade(trade.tradeId);
    expect(row.status).toBe('open');
    expect(row.stopLossAlgoId).toBe(trade.stopId);
    expect((await exchange.client.getOpenAlgoOrders(SYMBOL)).map((order) => order.algoId)).toEqual([trade.stopId]);
    expect(rendererSocket.emitNotification.mock.calls).toEqual([]);
  });

  it('keeps the trade open when the exchange refuses the close but still holds the position', async () => {
    const trade = await openTrade();
    recordExitOnExchange();
    api.leaveOnExchange(QUANTITY);

    await expect(closeThrough['trading.closeTradeExecution'](trade)).rejects.toThrow(REDUCE_ONLY_REJECTED);

    expect((await readTrade(trade.tradeId)).status).toBe('open');
    expect(rendererSocket.emitNotification.mock.calls).toEqual([]);
  });

  it('closes the long trade when the exchange holds only a short on the symbol', async () => {
    const trade = await openTrade();
    recordExitOnExchange();
    api.leaveOnExchange(`-${QUANTITY}`);

    await closeThrough['trading.closeTradeExecution'](trade);

    expect((await readTrade(trade.tradeId)).status).toBe('closed');
  });

  it('keeps the trade open when the close is refused for another reason', async () => {
    const trade = await openTrade();
    recordExitOnExchange();
    api.refuseMarketOrders(new Error('Margin is insufficient.'));

    await expect(closeThrough['trading.closeTradeExecution'](trade)).rejects.toThrow('Margin is insufficient.');

    expect((await readTrade(trade.tradeId)).status).toBe('open');
  });

  it('cancels every other order of the symbol when the route is close and cancel orders', async () => {
    const trade = await openTrade();
    recordExitOnExchange();
    api.placeRegularOrder();

    await closeThrough['futuresTrading.closePositionAndCancelOrders'](trade);

    expect(exchange.openRegularOrderIds()).toEqual([]);
  });

  it.each(ROUTES)('%s neither books nor announces a trade that the stream closed while the exit was being read', async (route) => {
    const trade = await openTrade();
    recordExitOnExchange();
    const readTrades = api.apiClient.getAccountTrades.bind(api.apiClient);
    const accountTrades = vi.spyOn(api.apiClient, 'getAccountTrades').mockImplementationOnce(async (params) => {
      await closeExecutionAndBroadcast(await readTrade(trade.tradeId), {
        exitPrice: parseFloat(EXIT_PRICE),
        exitReason: 'STOP_LOSS',
        exitSource: 'EXCHANGE_FILL',
        pnl: 4.5,
        pnlPercent: 0.9,
      }, { exchangeReportsBalance: true });
      return readTrades(params);
    });

    await closeThrough[route](trade);
    accountTrades.mockRestore();

    const row = await readTrade(trade.tradeId);
    expect(row.exitReason).toBe('STOP_LOSS');
    expect(parseFloat(row.pnl ?? '0')).toBeCloseTo(4.5, 8);
    expect(rendererSocket.emitPositionClosed).toHaveBeenCalledTimes(1);
    expect(rendererSocket.emitNotification.mock.calls).toEqual([]);
  });
});
