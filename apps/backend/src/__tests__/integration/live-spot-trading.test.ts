import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, type TradeExecution } from '../../db/schema';
import { SPOT_ORDER_IN_DOUBT } from '../../services/spot/spot-trade-row';
import { settleSpotOrder } from '../../services/spot/spot-order-turn';
import { applyStopLossUpdate } from '../../services/trailing-stop/trailing-stop-apply';
import { syncSpotOrders } from '../../services/spot/sync-spot-orders';
import { fakeSpotAccount } from '../helpers/fake-spot-account';
import { createLiveSpotWallet, readOrder, readTrades, spotFilters, type LiveSpotWallet } from '../helpers/live-spot-wallet';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

const screen = vi.hoisted(() => ({ emitRiskAlert: vi.fn(), emitNotification: vi.fn() }));

vi.mock('binance', async () => (await import('../helpers/fake-spot-account')).binanceSdkWithFakeSpotAccount());
vi.mock('../../services/auto-trading/min-notional-filter', () => ({ getMinNotionalFilterService: () => ({ getSymbolFilters: async () => spotFilters }) }));
vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => new Proxy(screen, { get: (target, name) => Reflect.get(target, name) ?? (() => undefined) }),
}));

const { SYMBOL } = fakeSpotAccount;
const PRICE_COLUMNS = ['entryPrice', 'quantity', 'stopLoss', 'takeProfit', 'exitPrice'] as const;
const REFUSED = { code: -1013, message: 'Filter failure: PERCENT_PRICE_BY_SIDE' };

let live: LiveSpotWallet;

type Ticket = Partial<Parameters<LiveSpotWallet['caller']['trading']['createOrder']>[0]>;

const order = (ticket: Ticket) =>
  live.caller.trading.createOrder({ walletId: live.wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: '0.1', marketType: 'SPOT', ...ticket });

const withNumbers = <T extends Partial<Record<(typeof PRICE_COLUMNS)[number], string | null>>>(row: T) => ({
  ...row,
  ...Object.fromEntries(PRICE_COLUMNS.filter((column) => column in row).map((column) => [column, row[column] === null ? null : Number(row[column])])),
});

const tradesNow = async (status?: string) => (await readTrades(live.wallet, status)).map(withNumbers);

const openTrade = async (): Promise<TradeExecution> => {
  const trades = await readTrades(live.wallet, 'open');
  expect(trades).toHaveLength(1);
  return trades[0] as TradeExecution;
};

const buyProtected = async (ticket: Ticket = {}): Promise<TradeExecution> => {
  await order({ stopLoss: '48000', takeProfit: '55000', ...ticket });
  return openTrade();
};

const workingLegs = () => fakeSpotAccount.workingOrders().map(({ type, stopPrice, origQty }) => ({ type, stopPrice, origQty })).sort((a, b) => a.stopPrice - b.stopPrice);

const settle = (orderId: string | null) => settleSpotOrder({ wallet: live.wallet, symbol: SYMBOL, orderId: orderId ?? '' });

describe('trading on a live spot wallet', () => {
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

  describe('buying', () => {
    it('opens the trade of a market order with a stop and a target working at the same time', async () => {
      const trade = await buyProtected();

      expect(withNumbers(trade)).toMatchObject({ entryPrice: 50000, quantity: 0.1, stopLoss: 48000, takeProfit: 55000 });
      expect(workingLegs()).toEqual([
        { type: 'STOP_LOSS', stopPrice: 48000, origQty: 0.1 },
        { type: 'TAKE_PROFIT', stopPrice: 55000, origQty: 0.1 },
      ]);
      expect([trade.stopLossOrderId, trade.takeProfitOrderId].sort()).toEqual(fakeSpotAccount.workingOrders().map(({ orderId }) => String(orderId)).sort());
    });

    it('protects only the coins received when the fee is paid with them', async () => {
      fakeSpotAccount.chargeFeesIn('BTC');

      await buyProtected();

      expect(workingLegs().map(({ origQty }) => origQty)).toEqual([0.0999, 0.0999]);
      expect(fakeSpotAccount.baseBalance().free).toBe(0);
    });

    it('waits for the fill of a limit order and protects each part that arrives', async () => {
      const { orderId } = await order({ type: 'LIMIT', price: '49000', stopLoss: '48000' });
      expect(await tradesNow('pending')).toMatchObject([{ entryOrderId: orderId, stopLoss: 48000 }]);
      expect(workingLegs()).toHaveLength(1);

      fakeSpotAccount.fill(orderId, 0.04, 49000);
      await settle(orderId);
      expect(workingLegs()).toContainEqual({ type: 'STOP_LOSS', stopPrice: 48000, origQty: 0.04 });

      fakeSpotAccount.fill(orderId, 0.06, 49000);
      await settle(orderId);
      expect(workingLegs()).toEqual([{ type: 'STOP_LOSS', stopPrice: 48000, origQty: 0.1 }]);
      expect(withNumbers(await openTrade())).toMatchObject({ quantity: 0.1, entryPrice: 49000 });
      expect(await readTrades(live.wallet, 'pending')).toHaveLength(0);
    });

    it('uses the stop moved while the order was waiting', async () => {
      const { orderId } = await order({ type: 'LIMIT', price: '49000', stopLoss: '48000' });
      const [waiting] = await readTrades(live.wallet, 'pending');
      await live.caller.trading.updateTradeExecutionSLTP({ id: waiting?.id ?? '', stopLoss: 47000 });

      fakeSpotAccount.fill(orderId, 0.1, 49000);
      await settle(orderId);

      expect(workingLegs()).toEqual([{ type: 'STOP_LOSS', stopPrice: 47000, origQty: 0.1 }]);
    });

    it('joins a second purchase to the open trade and protects the whole quantity', async () => {
      await buyProtected();
      fakeSpotAccount.moveMarketTo(48500);
      await order({ quantity: '0.1' });

      expect(withNumbers(await openTrade())).toMatchObject({ quantity: 0.2, entryPrice: 49250, stopLoss: 48000 });
      expect(workingLegs().map(({ origQty }) => origQty)).toEqual([0.2, 0.2]);
    });

    it('triggers a stop entry at the market when the price rises', async () => {
      const { orderId } = await order({ type: 'STOP_MARKET', stopPrice: '51000', stopLoss: '49000' });
      expect(fakeSpotAccount.order(orderId)).toMatchObject({ type: 'STOP_LOSS', side: 'BUY', stopPrice: 51000 });

      fakeSpotAccount.fill(orderId, 0.1, 51000);
      await settle(orderId);

      expect(withNumbers(await openTrade())).toMatchObject({ entryPrice: 51000, stopLossOrderId: expect.any(String) });
    });

    it('stores nothing when the exchange refuses the order', async () => {
      fakeSpotAccount.refuseNext('submitNewOrder', REFUSED);

      await expect(order({})).rejects.toThrow(REFUSED.message);

      expect(await readTrades(live.wallet)).toHaveLength(0);
    });

    it('warns that a new trade has no stop when the price already passed it before the fill was seen', async () => {
      const { orderId } = await order({ type: 'LIMIT', price: '49000', stopLoss: '48500' });
      fakeSpotAccount.fill(orderId, 0.1, 49000);
      fakeSpotAccount.moveMarketTo(48000);
      await settle(orderId);

      expect(screen.emitRiskAlert).toHaveBeenCalledTimes(1);
      expect(withNumbers(await openTrade())).toMatchObject({ stopLoss: null, stopLossOrderId: null });
    });
  });

  describe('moving and removing protection', () => {
    it('replaces the pair when the stop is moved and keeps the target', async () => {
      const { id } = await buyProtected();

      await live.caller.trading.updateTradeExecutionSLTP({ id, stopLoss: 49000 });

      expect(workingLegs()).toEqual([
        { type: 'STOP_LOSS', stopPrice: 49000, origQty: 0.1 },
        { type: 'TAKE_PROFIT', stopPrice: 55000, origQty: 0.1 },
      ]);
      expect(withNumbers(await openTrade())).toMatchObject({ stopLoss: 49000, takeProfit: 55000 });
    });

    it('refuses a stop above the price without touching the orders in place', async () => {
      const { id } = await buyProtected();
      const before = workingLegs();

      await expect(live.caller.trading.updateTradeExecutionSLTP({ id, stopLoss: 51000 })).rejects.toThrow('must be below');

      expect(workingLegs()).toEqual(before);
      expect(fakeSpotAccount.requestsOf('cancelOrder')).toBe(0);
    });

    it('puts the earlier stop and target back when the exchange refuses the new ones', async () => {
      const { id } = await buyProtected();
      fakeSpotAccount.refuseNext('submitNewOrderList', REFUSED);

      await expect(live.caller.trading.updateTradeExecutionSLTP({ id, stopLoss: 49000 })).rejects.toThrow(REFUSED.message);

      expect(workingLegs().map(({ stopPrice }) => stopPrice)).toEqual([48000, 55000]);
      expect(withNumbers(await openTrade())).toMatchObject({ stopLoss: 48000, takeProfit: 55000 });
    });

    it('finds the new pair when the answer of the exchange is lost', async () => {
      const { id } = await buyProtected();
      fakeSpotAccount.loseNextAnswerOf('submitNewOrderList');

      await live.caller.trading.updateTradeExecutionSLTP({ id, stopLoss: 49000 });

      expect(workingLegs().map(({ stopPrice }) => stopPrice)).toEqual([49000, 55000]);
      expect(fakeSpotAccount.requestsOf('submitNewOrderList')).toBe(2);
    });

    it('leaves only the stop when the target is removed', async () => {
      const { id } = await buyProtected();

      await live.caller.trading.cancelIndividualProtectionOrder({ executionIds: [id], type: 'takeProfit' });

      expect(workingLegs()).toEqual([{ type: 'STOP_LOSS', stopPrice: 48000, origQty: 0.1 }]);
      expect(withNumbers(await openTrade())).toMatchObject({ stopLoss: 48000, takeProfit: null, takeProfitOrderId: null });
    });

    it('says the trade closed when the stop filled during the move', async () => {
      const { id, stopLossOrderId } = await buyProtected();
      fakeSpotAccount.fill(stopLossOrderId ?? '', 0.1, 47990);
      fakeSpotAccount.moveMarketTo(49500);

      await expect(live.caller.trading.updateTradeExecutionSLTP({ id, stopLoss: 49000 })).rejects.toThrow('closed while');

      expect(await tradesNow('closed')).toMatchObject([{ exitReason: 'STOP_LOSS', exitPrice: 47990 }]);
      expect(workingLegs()).toHaveLength(0);
    });
  });

  describe('selling and closing', () => {
    it('sells everything once and cancels the pair', async () => {
      const { id } = await buyProtected();
      fakeSpotAccount.moveMarketTo(52000);

      const closed = await live.caller.trading.closeTradeExecution({ id });

      expect(withNumbers(closed)).toMatchObject({ exitPrice: 52000, openExecutions: [] });
      expect(await tradesNow('closed')).toMatchObject([{ exitReason: 'MANUAL_CLOSE', exitPrice: 52000 }]);
      expect(workingLegs()).toHaveLength(0);
      expect(fakeSpotAccount.baseBalance()).toEqual({ free: 0, locked: 0 });
      expect(await readOrder(closed.exitOrderId ?? '')).toMatchObject({ side: 'SELL', type: 'MARKET', status: 'FILLED', marketType: 'SPOT' });
    });

    it('sells once when two closes arrive together', async () => {
      const { id } = await buyProtected();
      const sales = fakeSpotAccount.requestsOf('submitNewOrder');

      const answers = await Promise.allSettled([live.caller.trading.closeTradeExecution({ id }), live.caller.trading.closeTradeExecution({ id })]);

      expect(answers.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(fakeSpotAccount.requestsOf('submitNewOrder')).toBe(sales + 1);
    });

    it('does not sell again when the stop filled before the close', async () => {
      const { id, stopLossOrderId } = await buyProtected();
      fakeSpotAccount.fill(stopLossOrderId ?? '', 0.1, 47990);
      const sales = fakeSpotAccount.requestsOf('submitNewOrder');

      expect(withNumbers(await live.caller.trading.closeTradeExecution({ id }))).toMatchObject({ exitPrice: 47990 });

      expect(fakeSpotAccount.requestsOf('submitNewOrder')).toBe(sales);
    });

    it('puts the stop and target back when the sale is refused', async () => {
      const { id } = await buyProtected();
      fakeSpotAccount.refuseNext('submitNewOrder', REFUSED);

      await expect(live.caller.trading.closeTradeExecution({ id })).rejects.toThrow(REFUSED.message);

      expect(workingLegs().map(({ stopPrice }) => stopPrice)).toEqual([48000, 55000]);
    });

    it('sells a part and keeps the rest protected', async () => {
      await buyProtected();

      await order({ side: 'SELL', quantity: '0.04' });

      expect(withNumbers(await openTrade())).toMatchObject({ quantity: 0.06 });
      expect(workingLegs().map(({ origQty }) => origQty)).toEqual([0.06, 0.06]);
    });

    it('sizes a sale by percent from the coins held', async () => {
      await buyProtected();

      await order({ side: 'SELL', quantity: undefined, percent: 50, referencePrice: 50000 });

      expect(withNumbers(await openTrade())).toMatchObject({ quantity: 0.05 });
    });

    it.each([
      ['there is no open trade', async () => { fakeSpotAccount.hold(1); }, { quantity: '0.1' }, 'no open position'],
      ['the quantity is above the trade', async () => { await buyProtected(); fakeSpotAccount.hold(1); }, { quantity: '0.2' }, 'can be sold'],
      ['the stop holds the coins of a limit sale', async () => { await buyProtected(); }, { type: 'LIMIT', price: '56000' }, 'hold these coins'],
    ] satisfies Array<[string, () => Promise<void>, Ticket, string]>)('refuses a sale when %s', async (_case, prepare, ticket, message) => {
      await prepare();
      const sent = fakeSpotAccount.requestsOf('submitNewOrder');

      await expect(order({ side: 'SELL', ...ticket })).rejects.toThrow(message);

      expect(fakeSpotAccount.requestsOf('submitNewOrder')).toBe(sent);
    });

    it('cancels a waiting purchase', async () => {
      await order({ type: 'LIMIT', price: '49000' });
      const [waiting] = await readTrades(live.wallet, 'pending');

      await live.caller.trading.cancelTradeExecution({ id: waiting?.id ?? '' });

      expect(await tradesNow()).toMatchObject([{ status: 'cancelled' }]);
      expect(fakeSpotAccount.quoteBalance().locked).toBe(0);
    });
  });

  describe('changing orders that still wait', () => {
    const waitFor = async (ticket: Ticket): Promise<TradeExecution> => {
      await order(ticket);
      const [waiting] = await readTrades(live.wallet, 'pending');
      return waiting as TradeExecution;
    };
    const moveTo = ({ id }: TradeExecution, newPrice: number) => live.caller.trading.updatePendingEntry({ id, newPrice });

    it('moves a waiting purchase and keeps its row, its stop and its target', async () => {
      const waiting = await waitFor({ type: 'LIMIT', price: '49000', stopLoss: '47000', takeProfit: '55000' });

      const moved = await moveTo(waiting, 48500);

      expect(moved).toMatchObject({ oldOrderId: waiting.entryOrderId, newPrice: '48500' });
      expect(fakeSpotAccount.workingOrders()).toMatchObject([{ type: 'LIMIT', side: 'BUY', price: 48500, origQty: 0.1 }]);
      expect(await tradesNow()).toMatchObject([{ id: waiting.id, status: 'pending', entryOrderId: moved.newOrderId, entryPrice: 48500, stopLoss: 47000, takeProfit: 55000 }]);

      fakeSpotAccount.fill(moved.newOrderId ?? '', 0.1, 48500);
      await settle(moved.newOrderId);
      expect(workingLegs().map(({ stopPrice }) => stopPrice)).toEqual([47000, 55000]);
    });

    it('moves only the part that was not filled', async () => {
      const waiting = await waitFor({ type: 'LIMIT', price: '49000', stopLoss: '47000' });
      fakeSpotAccount.fill(waiting.entryOrderId ?? '', 0.04, 49000);

      await moveTo(waiting, 48500);

      expect(await tradesNow('pending')).toMatchObject([{ quantity: 0.06, entryPrice: 48500 }]);
      expect(withNumbers(await openTrade())).toMatchObject({ quantity: 0.04 });
      expect(workingLegs()).toContainEqual({ type: 'STOP_LOSS', stopPrice: 47000, origQty: 0.04 });
    });

    it('puts the order back at its price when the exchange refuses the new one', async () => {
      const waiting = await waitFor({ type: 'LIMIT', price: '49000' });
      fakeSpotAccount.refuseNext('submitNewOrder', REFUSED);

      await expect(moveTo(waiting, 48500)).rejects.toThrow(REFUSED.message);

      expect(fakeSpotAccount.workingOrders()).toMatchObject([{ type: 'LIMIT', price: 49000, origQty: 0.1 }]);
      expect(await tradesNow('pending')).toMatchObject([{ id: waiting.id, entryPrice: 49000 }]);
    });

    it('refuses a stop entry below the price without touching the order in place', async () => {
      const waiting = await waitFor({ type: 'STOP_MARKET', stopPrice: '51000' });

      await expect(moveTo(waiting, 49500)).rejects.toThrow('Place it above the current price');

      expect(fakeSpotAccount.workingOrders()).toMatchObject([{ orderId: Number(waiting.entryOrderId), stopPrice: 51000 }]);
    });

    it('says the order is no longer waiting when it filled before the move', async () => {
      const waiting = await waitFor({ type: 'LIMIT', price: '49000' });
      fakeSpotAccount.fill(waiting.entryOrderId ?? '', 0.1, 49000);

      await expect(moveTo(waiting, 48500)).rejects.toThrow('no longer waiting');

      expect(withNumbers(await openTrade())).toMatchObject({ quantity: 0.1 });
      expect(fakeSpotAccount.workingOrders()).toHaveLength(0);
    });

    it('cancels every waiting order of the symbol and keeps the stop and the target', async () => {
      await buyProtected();
      await waitFor({ type: 'LIMIT', price: '49000' });

      await expect(live.caller.futuresTrading.cancelAllOrders({ walletId: live.wallet.id, symbol: SYMBOL })).resolves.toMatchObject({ success: true, cancelled: 1 });

      expect(workingLegs().map(({ type }) => type)).toEqual(['STOP_LOSS', 'TAKE_PROFIT']);
      expect(await readTrades(live.wallet, 'pending')).toHaveLength(0);
    });

    it('cancels a resting sale listed on the chart and frees its coins', async () => {
      await order({});
      const { orderId } = await order({ side: 'SELL', type: 'LIMIT', price: '52000', quantity: '0.05' });
      await expect(live.caller.futuresTrading.getOpenOrders({ walletId: live.wallet.id, symbol: SYMBOL })).resolves.toMatchObject([{ orderId, side: 'SELL' }]);

      await live.caller.futuresTrading.cancelOrder({ walletId: live.wallet.id, symbol: SYMBOL, orderId });

      expect(fakeSpotAccount.workingOrders()).toHaveLength(0);
      expect(await readOrder(orderId)).toMatchObject({ status: 'CANCELED' });
    });

    it('closes a trade whose coins were held by a resting sale once the waiting orders are cancelled', async () => {
      const { id } = await order({}).then(openTrade);
      await order({ side: 'SELL', type: 'LIMIT', price: '52000' });

      await live.caller.futuresTrading.cancelAllOrders({ walletId: live.wallet.id, symbol: SYMBOL });
      await live.caller.trading.closeTradeExecution({ id });

      expect(await tradesNow('open')).toEqual([]);
      expect(fakeSpotAccount.baseBalance()).toEqual({ free: 0, locked: 0 });
    });

    it('lists the resting orders of the wallet without asking the futures account', async () => {
      const { orderId } = await order({ type: 'LIMIT', price: '49000' });

      await expect(live.caller.futuresTrading.getOpenOrders({ walletId: live.wallet.id, symbol: SYMBOL })).resolves.toMatchObject([{ orderId }]);
      await expect(live.caller.futuresTrading.getOpenAlgoOrders({ walletId: live.wallet.id, symbol: SYMBOL })).resolves.toEqual([]);
    });
  });

  describe('checking the exchange', () => {
    it('closes the trade whose stop filled while the app was not listening', async () => {
      const { stopLossOrderId } = await buyProtected();
      fakeSpotAccount.fill(stopLossOrderId ?? '', 0.1, 47990);

      await syncSpotOrders(live.wallet);

      expect(await tradesNow('closed')).toMatchObject([{ exitReason: 'STOP_LOSS', exitPrice: 47990 }]);
    });

    it('trails the real stop on the exchange', async () => {
      const trade = await buyProtected();

      await expect(applyStopLossUpdate({
        execution: trade,
        newStopLoss: 49000,
        oldStopLoss: 48000,
        isFirstActivation: true,
        currentExtremePrice: 52000,
      })).resolves.toBe(true);

      expect(workingLegs().map(({ stopPrice }) => stopPrice)).toEqual([49000, 55000]);
      expect(withNumbers(await openTrade())).toMatchObject({ stopLoss: 49000, trailingActivatedAt: expect.any(Date) });
    });

    it('protects what is left when the stop filled only in part and ended', async () => {
      const { stopLossOrderId } = await buyProtected();
      fakeSpotAccount.fill(stopLossOrderId ?? '', 0.04, 47990);
      fakeSpotAccount.end(stopLossOrderId ?? '', 'EXPIRED');
      fakeSpotAccount.moveMarketTo(50000);

      await syncSpotOrders(live.wallet);

      expect(withNumbers(await openTrade())).toMatchObject({ quantity: 0.06 });
    });

    it('warns once about each level and forgets them when the pair is cancelled on the exchange', async () => {
      const { stopLossOrderId } = await buyProtected();
      fakeSpotAccount.end(stopLossOrderId ?? '', 'CANCELED');

      await syncSpotOrders(live.wallet);
      await syncSpotOrders(live.wallet);

      expect(withNumbers(await openTrade())).toMatchObject({ stopLoss: null, takeProfit: null, stopLossOrderId: null, takeProfitOrderId: null });
      expect(workingLegs()).toHaveLength(0);
    });

    it('changes nothing when everything is in place', async () => {
      await buyProtected();
      const cancels = fakeSpotAccount.requestsOf('cancelOrder');

      await syncSpotOrders(live.wallet);

      expect(fakeSpotAccount.requestsOf('cancelOrder')).toBe(cancels);
      expect(fakeSpotAccount.requestsOf('submitNewOrderList')).toBe(1);
    });

    it('drops an unconfirmed order that never reached the exchange', async () => {
      await getTestDatabase().insert(orders).values({
        orderId: 'x-lost', userId: live.wallet.userId, walletId: live.wallet.id, symbol: SYMBOL, side: 'BUY', type: 'LIMIT', price: '49000',
        origQty: '0.1', executedQty: '0', status: SPOT_ORDER_IN_DOUBT, marketType: 'SPOT', time: Date.now() - 60_000, updateTime: Date.now(),
      });

      await syncSpotOrders(live.wallet);

      expect(await readOrder('x-lost')).toBeUndefined();
      expect(await getTestDatabase().select().from(orders).where(and(eq(orders.walletId, live.wallet.id), eq(orders.symbol, SYMBOL)))).toHaveLength(0);
    });
  });
});
