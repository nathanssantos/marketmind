import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../logging/logger';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const EXCHANGE_UNREACHABLE = 'Network timeout';
const QUANTITY = '0.01';
const PART_LEFT = '0.004';
const FIRST_RETRY_WAIT = { timeout: 8000, interval: 50 };

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: '50000', leverage: 1 });

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
  }),
}));

const placeStop = (triggerPrice = '47000'): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice, quantity: QUANTITY, reduceOnly: true });

const ordersOnTheBook = (): string[] => [...exchange.openAlgoOrders('STOP_MARKET').map(({ algoId }) => algoId), ...exchange.openRegularOrderIds()];

const holdPosition = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
  const stop = placeStop();
  await createTestTradeExecution({
    userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: '49000', quantity: QUANTITY, stopLoss: '47000', stopLossAlgoId: stop,
  });
  api.leaveOnExchange(QUANTITY);
  const caller = createAuthenticatedCaller(user, session);
  const openEntryWithTheSameStop = () => createTestTradeExecution({
    userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: '49500', quantity: QUANTITY, stopLoss: '47000', stopLossAlgoId: stop,
  });
  return { stop, openEntryWithTheSameStop, close: () => caller.futuresTrading.closePositionAndCancelOrders({ walletId: wallet.id, symbol: SYMBOL }) };
};

const rightAfterTheClose = (act: () => void): void => {
  const submit = api.apiClient.submitNewOrder.bind(api.apiClient);
  vi.spyOn(api.apiClient, 'submitNewOrder').mockImplementation(async (order) => {
    const result = await submit(order);
    act();
    return result;
  });
};

describe('button that closes the position and cancels the orders of the symbol', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cancels every order that was there, by the app or by hand', async () => {
    const { close } = await holdPosition();
    api.placeRegularOrder({ issuedBy: 'hand' });

    await close();

    expect(ordersOnTheBook()).toEqual([]);
  });

  it('finds the stop on the exchange when the id stored on the trade is an old one', async () => {
    const { stop, close } = await holdPosition();
    await exchange.client.cancelAlgoOrder(stop);
    const movedStop = placeStop('48000');
    expect(ordersOnTheBook()).toEqual([movedStop]);

    await close();

    expect(ordersOnTheBook()).toEqual([]);
  });

  it('leaves alone an order placed right after the close was sent', async () => {
    const { close } = await holdPosition();
    let newer = '';
    rightAfterTheClose(() => {
      newer = placeStop('48000');
    });

    await close();

    expect(ordersOnTheBook()).toEqual([newer]);
  });

  it('tries again after a refused cancel, and still leaves a newer order alone', async () => {
    const { close } = await holdPosition();
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));

    await close();
    expect(ordersOnTheBook()).toHaveLength(1);

    exchange.acceptCancels();
    const newer = placeStop('48000');
    await vi.waitFor(() => expect(ordersOnTheBook()).toEqual([newer]), FIRST_RETRY_WAIT);
  });

  it.each([
    ['the cancels are answered', () => undefined],
    ['the first cancels are refused', () => exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE))],
  ])('keeps the stop two entries share when only a part of the close filled and %s', async (_case, prepareCancels) => {
    const { stop, openEntryWithTheSameStop, close } = await holdPosition();
    await openEntryWithTheSameStop();
    rightAfterTheClose(() => api.leaveOnExchange(PART_LEFT));
    prepareCancels();
    const left = vi.spyOn(logger, 'warn');

    await close();
    exchange.acceptCancels();
    await vi.waitFor(() => expect(left).toHaveBeenCalledWith(expect.objectContaining({ orderId: stop }), expect.stringContaining('still held after the close')), FIRST_RETRY_WAIT);

    expect(ordersOnTheBook()).toEqual([stop]);
  });

  it('takes the stop off at the retry when the exchange showed the old size right after the close', async () => {
    const { stop, close } = await holdPosition();
    rightAfterTheClose(() => api.leaveOnExchange(QUANTITY));

    await close();
    expect(ordersOnTheBook()).toEqual([stop]);

    api.leaveOnExchange('0');
    await vi.waitFor(() => expect(ordersOnTheBook()).toEqual([]), FIRST_RETRY_WAIT);
  });

  it('cancels nothing when the exchange refuses the close', async () => {
    const { stop, close } = await holdPosition();
    api.refuseMarketOrders(new Error('Margin is insufficient.'));

    await expect(close()).rejects.toThrow();

    expect(ordersOnTheBook()).toEqual([stop]);
  });

  it('cancels the stored stop and logs a warning when the open orders cannot be read', async () => {
    const { close } = await holdPosition();
    const byHand = api.placeRegularOrder({ issuedBy: 'hand' });
    const warned = vi.spyOn(logger, 'warn');
    api.failOpenOrderReads(new Error(EXCHANGE_UNREACHABLE));

    await close();

    expect(ordersOnTheBook()).toEqual([byHand]);
    expect(warned).toHaveBeenCalledWith(expect.objectContaining({ symbol: SYMBOL }), expect.stringContaining('placed by hand may stay'));
  });
});
