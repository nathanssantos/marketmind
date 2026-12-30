import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, type TradeExecution } from '../../db/schema';
import { settleSpotOrder } from '../../services/spot/spot-order-turn';
import { SPOT_ORDER_IN_DOUBT } from '../../services/spot/spot-trade-row';
import { syncSpotOrders } from '../../services/spot/sync-spot-orders';
import { CHECK_UNCONFIRMED_ORDER_AFTER_MS } from '../../services/spot/unconfirmed-order-times';
import { fakeSpotAccount } from '../helpers/fake-spot-account';
import { createLiveSpotWallet, readOrder, readTrades, spotFilters, type LiveSpotWallet } from '../helpers/live-spot-wallet';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

const screen = vi.hoisted(() => ({ emitRiskAlert: vi.fn(), emitNotification: vi.fn() }));

vi.mock('binance', async () => (await import('../helpers/fake-spot-account')).binanceSdkWithFakeSpotAccount());
vi.mock('../../services/min-notional-filter', () => ({ getMinNotionalFilterService: () => ({ getSymbolFilters: async () => spotFilters }) }));
vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => new Proxy(screen, { get: (target, name) => Reflect.get(target, name) ?? (() => undefined) }),
}));

const { SYMBOL } = fakeSpotAccount;
const NOT_ANSWERED = { code: -1007, message: 'Timeout waiting for response from backend server. Send status unknown; execution status unknown.' };
const LOOKUPS_OF_AN_ORDER = 3;
const LOOKUPS_OF_A_PAIR = 6;
const LONG_AGO_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

let live: LiveSpotWallet;

type Ticket = Partial<Parameters<LiveSpotWallet['caller']['trading']['createOrder']>[0]>;

const order = (ticket: Ticket) =>
  live.caller.trading.createOrder({ walletId: live.wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: '0.1', marketType: 'SPOT', ...ticket });

const onlyTrade = async (status: string): Promise<TradeExecution> => {
  const trades = await readTrades(live.wallet, status);
  expect(trades).toHaveLength(1);
  return trades[0] as TradeExecution;
};

const buyProtected = async (): Promise<TradeExecution> => {
  await order({ stopLoss: '48000', takeProfit: '55000' });
  return onlyTrade('open');
};

const waitToBuy = async (ticket: Ticket): Promise<TradeExecution> => {
  await order({ type: 'LIMIT', price: '49000', ...ticket });
  return onlyTrade('pending');
};

const sales = () =>
  fakeSpotAccount.workingOrders().filter(({ side }) => side === 'SELL').map(({ stopPrice, origQty }) => ({ stopPrice, origQty })).sort((a, b) => a.stopPrice - b.stopPrice);

const purchases = () => fakeSpotAccount.workingOrders().filter(({ side }) => side === 'BUY').map(({ price }) => price);

const letTimePassForOrdersInDoubt = async (): Promise<void> => {
  await getTestDatabase().update(orders).set({ time: Date.now() - LONG_AGO_MS })
    .where(and(eq(orders.walletId, live.wallet.id), eq(orders.status, SPOT_ORDER_IN_DOUBT)));
};

const settle = (orderId: string | null) => settleSpotOrder({ wallet: live.wallet, symbol: SYMBOL, orderId: orderId ?? '' });
const moveStop = (id: string, stopLoss: number) => live.caller.trading.updateTradeExecutionSLTP({ id, stopLoss });
const noticeKeys = () => screen.emitRiskAlert.mock.calls.map(([, alert]) => alert.translation.key);
const levelsOf = ({ stopLoss, takeProfit }: TradeExecution) => [stopLoss, takeProfit].map((level) => (level === null ? null : Number(level)));

describe('failures while trading on a live spot wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeSpotAccount.reset();
    screen.emitRiskAlert.mockClear();
    screen.emitNotification.mockClear();
    live = await createLiveSpotWallet();
  });

  it('keeps the stop of an entry whose first fill is too small for a sell order and places it with the next fill', async () => {
    const { entryOrderId } = await waitToBuy({ stopLoss: '48000' });

    fakeSpotAccount.fill(entryOrderId ?? '', 0.00005, 49000);
    await settle(entryOrderId);
    expect(sales()).toEqual([]);
    expect(levelsOf(await onlyTrade('open'))).toEqual([48000, null]);
    expect(noticeKeys()).toEqual([]);

    fakeSpotAccount.fill(entryOrderId ?? '', 0.09995, 49000);
    await settle(entryOrderId);
    expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.1 }]);
  });

  it('sends a small stop while an unrelated purchase waits', async () => {
    await waitToBuy({ price: '40000' });

    await order({ quantity: '0.0001', stopLoss: '47500' });

    expect(sales()).toEqual([{ stopPrice: 47500, origQty: 0.0001 }]);
  });

  it('warns that the stop of a purchase is not confirmed and places it as soon as it is certain it never arrived', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout');
    fakeSpotAccount.letNextPass('submitNewOrder');
    fakeSpotAccount.refuseNext('submitNewOrder', NOT_ANSWERED);
    await order({ stopLoss: '48000' });
    const check = timers.mock.calls.find(([, delay]) => delay === CHECK_UNCONFIRMED_ORDER_AFTER_MS)?.[0];
    timers.mockRestore();
    expect(sales()).toEqual([]);
    expect(noticeKeys()).toEqual(['stopNotConfirmed']);

    await letTimePassForOrdersInDoubt();
    (check as () => void)();

    await vi.waitFor(() => expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.1 }]), { timeout: 5_000 });
  });

  it('shows the rest of a purchase filled in part as a waiting purchase that can be moved and cancelled', async () => {
    const { entryOrderId } = await waitToBuy({ stopLoss: '47000' });
    fakeSpotAccount.fill(entryOrderId ?? '', 0.04, 49000);
    await settle(entryOrderId);
    const rest = await onlyTrade('pending');
    expect(rest).toMatchObject({ entryOrderId, stopLoss: null });
    expect(Number(rest.quantity)).toBe(0.06);

    await live.caller.trading.updatePendingEntry({ id: rest.id, newPrice: 48500 });
    const moved = await onlyTrade('pending');
    expect(purchases()).toEqual([48500]);

    fakeSpotAccount.fill(moved.entryOrderId ?? '', 0.06, 48500);
    await settle(moved.entryOrderId);
    expect(await readTrades(live.wallet, 'pending')).toEqual([]);
    expect(Number((await onlyTrade('open')).quantity)).toBe(0.1);
    expect(sales()).toEqual([{ stopPrice: 47000, origQty: 0.1 }]);
  });

  it('ends a waiting purchase the exchange no longer keeps and still looks after the stop', async () => {
    await buyProtected();
    const { id, entryOrderId } = await waitToBuy({ price: '40000' });
    await getTestDatabase().update(orders).set({ time: Date.now() - 100 * DAY_MS }).where(eq(orders.orderId, entryOrderId ?? ''));
    fakeSpotAccount.end(entryOrderId ?? '', 'CANCELED');
    fakeSpotAccount.refuseNext('getOrder', { code: -2013, message: 'Order does not exist.' });

    await syncSpotOrders(live.wallet);

    expect((await readTrades(live.wallet, 'cancelled')).map((trade) => trade.id)).toEqual([id]);
    expect(await readOrder(entryOrderId ?? '')).toMatchObject({ status: 'EXPIRED' });
    expect(sales()).toHaveLength(2);
  });

  describe('when the answer to a moved purchase is lost', () => {
    it('does not buy again and keeps the row of the order that was placed', async () => {
      const waiting = await waitToBuy({ stopLoss: '47000' });
      fakeSpotAccount.loseNextAnswerOf('submitNewOrder', { failedLookups: LOOKUPS_OF_AN_ORDER });

      await expect(live.caller.trading.updatePendingEntry({ id: waiting.id, newPrice: 48500 })).rejects.toThrow('did not confirm');
      await syncSpotOrders(live.wallet);

      expect(purchases()).toEqual([48500]);
      const moved = await onlyTrade('pending');
      expect(moved).toMatchObject({ id: waiting.id, entryOrderId: fakeSpotAccount.lastOrderId() });
      expect(levelsOf(moved)).toEqual([47000, null]);
    });

    it('cancels the row once it is certain that the order never arrived', async () => {
      const waiting = await waitToBuy({});
      fakeSpotAccount.refuseNext('submitNewOrder', NOT_ANSWERED);

      await expect(live.caller.trading.updatePendingEntry({ id: waiting.id, newPrice: 48500 })).rejects.toThrow('did not confirm');
      await syncSpotOrders(live.wallet);
      expect(await onlyTrade('pending')).toMatchObject({ id: waiting.id });

      await letTimePassForOrdersInDoubt();
      await syncSpotOrders(live.wallet);
      expect(await onlyTrade('cancelled')).toMatchObject({ id: waiting.id });
      expect(purchases()).toEqual([]);
    });
  });

  describe('when the answer to the stop and target is lost', () => {
    it('links the pair that was placed and closes the trade by its stop', async () => {
      const { id } = await buyProtected();
      fakeSpotAccount.loseNextAnswerOf('submitNewOrderList', { failedLookups: LOOKUPS_OF_A_PAIR });

      await expect(moveStop(id, 49000)).rejects.toThrow('did not confirm');
      await syncSpotOrders(live.wallet);

      expect(sales()).toEqual([{ stopPrice: 49000, origQty: 0.1 }, { stopPrice: 55000, origQty: 0.1 }]);
      const { stopLossOrderId } = await onlyTrade('open');
      fakeSpotAccount.fill(stopLossOrderId ?? '', 0.1, 48990);
      await settle(stopLossOrderId);
      expect(await onlyTrade('closed')).toMatchObject({ exitReason: 'STOP_LOSS' });
    });

    it('counts a stop that filled before it was confirmed', async () => {
      const { id } = await buyProtected();
      fakeSpotAccount.loseNextAnswerOf('submitNewOrderList', { failedLookups: LOOKUPS_OF_A_PAIR });
      await expect(moveStop(id, 49000)).rejects.toThrow('did not confirm');
      const stop = fakeSpotAccount.workingOrders().find(({ stopPrice }) => stopPrice === 49000);
      const orderId = String(stop?.orderId);

      fakeSpotAccount.fill(orderId, 0.1, 48990);
      await settle(orderId);

      expect(await onlyTrade('closed')).toMatchObject({ exitReason: 'STOP_LOSS', exitOrderId: orderId });
    });

    it('sells at the market when the pair never arrived and the price passed the stop meanwhile', async () => {
      await buyProtected();
      fakeSpotAccount.refuseNext('submitNewOrderList', NOT_ANSWERED);
      await order({ side: 'SELL', quantity: '0.04' });
      expect(sales()).toEqual([]);

      fakeSpotAccount.moveMarketTo(47000);
      await letTimePassForOrdersInDoubt();
      await syncSpotOrders(live.wallet);

      expect(Number((await onlyTrade('closed')).exitPrice)).toBe(47000);
      expect(fakeSpotAccount.baseBalance()).toEqual({ free: 0, locked: 0 });
    });

    it('places the pair again when it never arrived and the price is still between the levels', async () => {
      await buyProtected();
      fakeSpotAccount.refuseNext('submitNewOrderList', NOT_ANSWERED);
      await order({ side: 'SELL', quantity: '0.04' });

      await letTimePassForOrdersInDoubt();
      await syncSpotOrders(live.wallet);

      expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.06 }, { stopPrice: 55000, origQty: 0.06 }]);
      expect(noticeKeys()).toEqual(['stopNotConfirmed']);
    });
  });

  it('puts the stop and target back after a cancel of its own whose answer was lost', async () => {
    const { id } = await buyProtected();
    fakeSpotAccount.loseNextAnswerOf('cancelOrder', { failedLookups: 1 });

    await expect(moveStop(id, 49000)).rejects.toThrow();
    await syncSpotOrders(live.wallet);

    expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.1 }, { stopPrice: 55000, origQty: 0.1 }]);
    expect(levelsOf(await onlyTrade('open'))).toEqual([48000, 55000]);
    expect(screen.emitNotification).not.toHaveBeenCalled();
  });

  it('forgets a cancel that never reached the exchange, so a later one made there is noticed', async () => {
    const { id, stopLossOrderId } = await buyProtected();
    fakeSpotAccount.refuseNext('cancelOrder', NOT_ANSWERED);
    fakeSpotAccount.refuseNext('cancelOrder', NOT_ANSWERED);
    await expect(moveStop(id, 49000)).rejects.toThrow();
    await syncSpotOrders(live.wallet);

    fakeSpotAccount.end(stopLossOrderId ?? '', 'CANCELED');
    await syncSpotOrders(live.wallet);

    expect(levelsOf(await onlyTrade('open'))).toEqual([null, null]);
  });

  it('leaves the stop and target alone while the rules of the symbol cannot be read', async () => {
    const { id } = await buyProtected();
    const [rules] = [spotFilters.get(SYMBOL)];
    spotFilters.delete(SYMBOL);
    try {
      await syncSpotOrders(live.wallet);
      await expect(moveStop(id, 49000)).rejects.toThrow('could not be read');
    } finally {
      if (rules) spotFilters.set(SYMBOL, rules);
    }

    expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.1 }, { stopPrice: 55000, origQty: 0.1 }]);
    expect(fakeSpotAccount.requestsOf('cancelOrder')).toBe(0);
  });

  it('keeps the earlier stop when a second purchase brings one the price already passed', async () => {
    await buyProtected();
    const { entryOrderId } = await waitToBuy({ stopLoss: '48500' });
    fakeSpotAccount.fill(entryOrderId ?? '', 0.1, 49000);
    fakeSpotAccount.moveMarketTo(48300);

    await settle(entryOrderId);

    expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.2 }, { stopPrice: 55000, origQty: 0.2 }]);
    expect(levelsOf(await onlyTrade('open'))).toEqual([48000, 55000]);
    expect(noticeKeys()).toEqual(['stopNotMoved']);
  });

  it('answers a market purchase as accepted when its fills cannot be read yet', async () => {
    fakeSpotAccount.refuseNext('getOrder', NOT_ANSWERED);

    await expect(order({ stopLoss: '48000' })).resolves.toMatchObject({ orderId: expect.any(String) });
    await syncSpotOrders(live.wallet);

    expect(Number((await onlyTrade('open')).quantity)).toBe(0.1);
    expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.1 }]);
  });

  it('lists a purchase filled in part and cancels the rest when the position closes', async () => {
    const { entryOrderId } = await waitToBuy({ stopLoss: '48000' });
    fakeSpotAccount.fill(entryOrderId ?? '', 0.04, 49000);
    await settle(entryOrderId);
    await expect(live.caller.futuresTrading.getOpenOrders({ walletId: live.wallet.id, symbol: SYMBOL })).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ orderId: entryOrderId, status: 'PARTIALLY_FILLED' })]),
    );

    const { stopLossOrderId } = await onlyTrade('open');
    fakeSpotAccount.fill(stopLossOrderId ?? '', 0.04, 47990);
    await settle(stopLossOrderId);

    expect(fakeSpotAccount.workingOrders()).toEqual([]);
    expect(await readOrder(entryOrderId ?? '')).toMatchObject({ status: 'CANCELED' });
  });

  it('keeps a purchase placed after the stop filled, even when the app hears of the stop later', async () => {
    const { stopLossOrderId } = await buyProtected();
    const soldAt = Date.now() - 30_000;
    fakeSpotAccount.fill(stopLossOrderId ?? '', 0.1, 47990);
    fakeSpotAccount.setUpdateTime(stopLossOrderId ?? '', soldAt);
    await order({ type: 'LIMIT', price: '46000' });

    await syncSpotOrders(live.wallet);

    await onlyTrade('closed');
    expect(purchases()).toEqual([46000]);
  });

  it('keeps a purchase placed after the last position closed', async () => {
    const { id } = await buyProtected();
    await live.caller.trading.closeTradeExecution({ id });
    await waitToBuy({});

    await syncSpotOrders(live.wallet);

    expect(purchases()).toEqual([49000]);
  });

  it('takes the fee of a sale from the coins when it is charged in the coin sold', async () => {
    await order({ stopLoss: '48000' });
    fakeSpotAccount.chargeEveryFeeInTheCoin();

    await order({ side: 'SELL', quantity: '0.04' });

    expect(Number((await onlyTrade('open')).quantity)).toBe(0.05996);
    expect(sales()).toEqual([{ stopPrice: 48000, origQty: 0.05996 }]);
  });
});
