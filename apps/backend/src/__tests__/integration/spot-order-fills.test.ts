import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution, Wallet } from '../../db/schema';
import { settleSpotOrder } from '../../services/spot/spot-order-turn';
import { fakeSpotAccount } from '../helpers/fake-spot-account';
import { createLiveSpotWallet, placeAndStore, readOrder, readTrades, storeWaitingEntry, type SpotOrderRequest } from '../helpers/live-spot-wallet';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

vi.mock('binance', async () => (await import('../helpers/fake-spot-account')).binanceSdkWithFakeSpotAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({ getSymbolFilters: async () => (await import('../helpers/live-spot-wallet')).spotFilters }),
}));

const { SYMBOL } = fakeSpotAccount;

describe('what a live spot order executed', () => {
  let wallet: Wallet;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    fakeSpotAccount.reset();
    ({ wallet } = await createLiveSpotWallet());
  });

  const place = (request: SpotOrderRequest): Promise<string> => placeAndStore(wallet, request);
  const waitForEntry = (orderId: string, quantity: number, price: number): Promise<void> => storeWaitingEntry(wallet, { orderId, quantity, price, stopLoss: '45000' });
  const settle = (orderId: string) => settleSpotOrder({ wallet, symbol: SYMBOL, orderId });
  const buy = async (quantity: number): Promise<void> => {
    await settle(await place({ side: 'BUY', quantity }));
  };
  const sell = async (quantity: number): Promise<void> => {
    await settle(await place({ side: 'SELL', quantity }));
  };

  const trades = (status?: string): Promise<TradeExecution[]> => readTrades(wallet, status);

  const onlyTrade = async (): Promise<TradeExecution> => {
    const stored = await trades();
    expect(stored).toHaveLength(1);
    return stored[0]!;
  };

  const numbersOf = ({ status, quantity, entryPrice, entryFee }: TradeExecution) => ({
    status, quantity: parseFloat(quantity), entryPrice: parseFloat(entryPrice), entryFee: parseFloat(entryFee ?? '0'),
  });

  const orderRow = async (orderId: string) => {
    const stored = await readOrder(orderId);
    return { status: stored?.status, executedQty: parseFloat(stored?.executedQty ?? 'NaN') };
  };

  it('opens a trade with the price, the size and the fee of a market buy', async () => {
    const orderId = await place({ side: 'BUY', quantity: 0.01 });

    await settle(orderId);

    expect(numbersOf(await onlyTrade())).toEqual({ status: 'open', quantity: 0.01, entryPrice: 50_000, entryFee: 0.5 });
    expect(await orderRow(orderId)).toEqual({ status: 'FILLED', executedQty: 0.01 });
  });

  it('is counted once however many times it is read', async () => {
    const orderId = await place({ side: 'BUY', quantity: 0.01 });

    await Promise.all([settle(orderId), settle(orderId), settle(orderId)]);

    expect(numbersOf(await onlyTrade())).toMatchObject({ quantity: 0.01, entryFee: 0.5 });
  });

  it('leaves out of the held size the fee paid in the coin', async () => {
    fakeSpotAccount.chargeFeesIn('BTC');

    await buy(0.01);

    const trade = await onlyTrade();
    expect(numbersOf(trade)).toEqual({ status: 'open', quantity: 0.00999, entryPrice: 50_000, entryFee: 0.5 });
    expect(parseFloat(trade.quantity)).toBe(fakeSpotAccount.baseBalance().free);
  });

  it('values in dollars the fee paid in BNB', async () => {
    fakeSpotAccount.chargeFeesIn('BNB');

    await buy(0.01);

    expect((await onlyTrade()).entryFee).toSatisfy((fee: string) => Math.abs(parseFloat(fee) - 0.5) < 0.0001);
  });

  it('joins a second buy at the average price', async () => {
    await buy(0.01);
    fakeSpotAccount.moveMarketTo(56_000);
    await buy(0.02);

    expect(numbersOf(await onlyTrade())).toEqual({ status: 'open', quantity: 0.03, entryPrice: 54_000, entryFee: 1.62 });
  });

  it('turns a waiting entry into the open trade, part by part', async () => {
    const orderId = await place({ side: 'BUY', type: 'LIMIT', quantity: 0.03, price: 48_000 });
    await waitForEntry(orderId, 0.03, 48_000);

    fakeSpotAccount.fill(orderId, 0.01, 48_000);
    await settle(orderId);
    expect((await trades('open')).map(numbersOf)).toMatchObject([{ quantity: 0.01, entryPrice: 48_000 }]);
    expect((await trades('pending')).map(numbersOf)).toMatchObject([{ quantity: 0.02, entryPrice: 48_000 }]);

    fakeSpotAccount.fill(orderId, 0.02, 47_400);
    await settle(orderId);
    expect(await trades('pending')).toEqual([]);
    const [trade] = await trades('open');
    expect(numbersOf(trade as TradeExecution)).toMatchObject({ status: 'open', quantity: 0.03, entryPrice: 47_600 });
    expect(trade?.stopLoss).toBe('45000.00000000');
  });

  it('keeps two waiting entries of one coin apart until each one fills', async () => {
    const [first, second] = [await place({ side: 'BUY', type: 'LIMIT', quantity: 0.01, price: 48_000 }), await place({ side: 'BUY', type: 'LIMIT', quantity: 0.02, price: 46_500 })];
    await waitForEntry(first, 0.01, 48_000);
    await waitForEntry(second, 0.02, 46_500);

    fakeSpotAccount.fill(second, 0.02, 46_500);
    await settle(second);
    expect((await trades('open')).map(numbersOf)).toMatchObject([{ quantity: 0.02, entryPrice: 46_500 }]);
    expect((await trades('pending')).map(({ entryOrderId }) => entryOrderId)).toEqual([first]);

    fakeSpotAccount.fill(first, 0.01, 48_000);
    await settle(first);
    expect((await trades('open')).map(numbersOf)).toMatchObject([{ quantity: 0.03, entryPrice: 47_000 }]);
    expect(await trades('pending')).toEqual([]);
  });

  it('discards the waiting entry that ended with nothing bought', async () => {
    const orderId = await place({ side: 'BUY', type: 'LIMIT', quantity: 0.01, price: 48_000 });
    await waitForEntry(orderId, 0.01, 48_000);
    fakeSpotAccount.end(orderId, 'CANCELED');

    await settle(orderId);

    expect(await onlyTrade()).toMatchObject({ status: 'cancelled' });
    expect(await orderRow(orderId)).toEqual({ status: 'CANCELED', executedQty: 0 });
  });

  it('reduces the trade when a part is sold and keeps the result of that part', async () => {
    await buy(0.02);
    fakeSpotAccount.moveMarketTo(55_000);

    await sell(0.005);

    const trade = await onlyTrade();
    expect(numbersOf(trade)).toEqual({ status: 'open', quantity: 0.015, entryPrice: 50_000, entryFee: 0.75 });
    expect(parseFloat(trade.partialClosePnl!)).toBeCloseTo(25 - 0.25 - 0.275, 6);
  });

  it('closes the trade with the result the account really had', async () => {
    fakeSpotAccount.chargeFeesIn('BTC');
    await buy(0.01);
    fakeSpotAccount.moveMarketTo(55_000);
    fakeSpotAccount.splitNextMarketOrderInto(0.004, 0.00599);

    await sell(0.00999);

    const trade = await onlyTrade();
    expect(trade).toMatchObject({ status: 'closed', exitReason: 'MANUAL_CLOSE' });
    expect(parseFloat(trade.exitPrice!)).toBe(55_000);
    expect(parseFloat(trade.pnl!)).toBeCloseTo(fakeSpotAccount.quoteBalance().free - 10_000, 6);
  });

  it('adds up a sale that filled in parts read one by one', async () => {
    await buy(0.02);
    const orderId = await place({ side: 'SELL', type: 'LIMIT', quantity: 0.02, price: 60_000 });
    fakeSpotAccount.fill(orderId, 0.015, 60_000);
    await settle(orderId);
    expect(numbersOf(await onlyTrade())).toMatchObject({ status: 'open', quantity: 0.005 });

    fakeSpotAccount.fill(orderId, 0.005, 60_400);
    await settle(orderId);

    const trade = await onlyTrade();
    expect(numbersOf(trade)).toMatchObject({ status: 'closed', quantity: 0.02, entryFee: 1 });
    expect(parseFloat(trade.exitPrice!)).toBe(60_100);
    expect(parseFloat(trade.pnl!)).toBeCloseTo(fakeSpotAccount.quoteBalance().free - 10_000, 6);
    expect(parseFloat(trade.pnlPercent!)).toBeCloseTo((parseFloat(trade.pnl!) / 1000) * 100, 2);
  });

  it('closes the trade when what is left is too small to be sold', async () => {
    fakeSpotAccount.chargeFeesIn('BTC');
    await buy(0.00105);

    await sell(0.00104);

    expect(await onlyTrade()).toMatchObject({ status: 'closed' });
    expect(fakeSpotAccount.baseBalance().free).toBeGreaterThan(0);
  });

  it('is completed by the next reading when the exchange is late with a trade', async () => {
    fakeSpotAccount.splitNextMarketOrderInto(0.004, 0.006);
    const orderId = await place({ side: 'BUY', quantity: 0.01 });
    fakeSpotAccount.hideTheLastTradeFor(4);

    await settle(orderId);
    expect(numbersOf(await onlyTrade())).toMatchObject({ quantity: 0.004 });
    expect(await orderRow(orderId)).toEqual({ status: 'PARTIALLY_FILLED', executedQty: 0.004 });

    await settle(orderId);
    expect(numbersOf(await onlyTrade())).toMatchObject({ quantity: 0.01 });
    expect(await orderRow(orderId)).toEqual({ status: 'FILLED', executedQty: 0.01 });
  });

  it('is left alone when the order was made outside the app', async () => {
    const { orderId } = await new fakeSpotAccount.Client().submitNewOrder({ symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: 0.01 });

    expect(await settle(String(orderId))).toBeNull();

    expect(await trades()).toEqual([]);
  });
});
