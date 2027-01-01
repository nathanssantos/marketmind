import { calculateTotalFees } from '@marketmind/types';
import { USDMClient, type WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { forgetCommissionPrices } from '../../services/wallets/commission-in-quote-asset';
import { encryptApiKey } from '../../services/account/encryption';
import type { FuturesAccountUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { fakeFuturesAccount, type MarketOrderPlan } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const notifications = vi.hoisted(() => ({ sent: [] as Array<{ title: string; message: string }> }));

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', async (importOriginal) => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitNotification') {
        return (_walletId: string, notification: { title: string; message: string }) => notifications.sent.push(notification);
      }
      return typeof property === 'string' && property.startsWith('emit') ? () => undefined : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

import { binanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { EXCHANGE_SETTLEMENT } from '../../services/trading/reverse-live-position';
import { RESIZE_DEBOUNCE_MS } from '../../services/user-stream/protection-resize-scheduler';
import { resizeProtection } from '../../services/user-stream/resize-protection';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = 48_000;
const STOP_PRICE = 47_000;
const SECOND_STOP_PRICE = 46_000;
const QUANTITY = 0.01;
const FIRST_FILL = 0.006;
const LEFT = 0.004;
const FIRST_PRICE = 50_000;
const SECOND_PRICE = 49_000;
const AVERAGE_PRICE = 49_600;
const PROFIT_OF_BOTH_PARTS = 16;
const MOST_FEES = 1;
const ENTRY_FEE_IN_BNB = 0.0002;
const BNB_PRICE = 600;
const ENTRY_FEE_IN_USDT = 0.12;
const CENTS = 6;
const READS_WHILE_THE_SECOND_CLOSE_WAITS = 50;
const LEFTOVER_CLOSED = 'Leftover position closed';
const LEFTOVER_NOT_CLOSED = 'Leftover position not closed';

const ROUTES = ['trading.closeTradeExecution', 'futuresTrading.closePosition', 'futuresTrading.closePositionAndCancelOrders'] as const;
type Route = (typeof ROUTES)[number];

const FILLS_IN_PART: MarketOrderPlan = { fills: FIRST_FILL, at: FIRST_PRICE, leaves: 'EXPIRED' };
const FILLS_THE_REST: MarketOrderPlan = { at: SECOND_PRICE };
const REFUSAL = Object.assign(new Error('Margin is insufficient.'), { code: -2019 });
const REDUCE_ONLY_REFUSAL = Object.assign(new Error('ReduceOnly Order is rejected.'), { code: -2022 });
const LOST_ANSWER = Object.assign(new Error('Timeout waiting for response from backend server. Send status unknown; execution status unknown.'), { code: -1007 });
const WHOLE_CLOSE = { side: 'SELL', quantity: QUANTITY, reduceOnly: true };
const REST_CLOSE = { side: 'SELL', quantity: LEFT, reduceOnly: true };

describe('a manual close of a live futures position that fills in part', () => {
  const stream = binanceFuturesUserStreamService;
  let wallet: Wallet;
  let executionId: string;
  let stopId: string;
  let close: Record<Route, () => Promise<unknown>>;
  let resizesDue: Array<() => Promise<unknown>>;

  const storedTrade = async (id = executionId) => {
    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
    if (!row) throw new Error('The trade is gone from the database');
    return {
      status: row.status,
      quantity: parseFloat(row.quantity),
      exitPrice: row.exitPrice === null ? null : parseFloat(row.exitPrice),
      partialProfit: parseFloat(row.partialClosePnl ?? '0'),
      profit: parseFloat(row.pnl ?? '0'),
    };
  };

  const expectClosedWithBothParts = async (id = executionId): Promise<void> => {
    const trade = await storedTrade(id);
    expect(trade).toMatchObject({ status: 'closed', exitPrice: AVERAGE_PRICE });
    expect(trade.profit).toBeLessThan(PROFIT_OF_BOTH_PARTS);
    expect(trade.profit).toBeGreaterThan(PROFIT_OF_BOTH_PARTS - MOST_FEES);
  };

  const profitable = (event: FuturesOrderUpdate): FuturesOrderUpdate => ({ ...event, o: { ...event.o, rp: '1' } });
  const orderReport = (orderId: string): Promise<void> => handleOrderUpdate(stream, wallet.id, profitable(fakeFuturesAccount.reportOf(orderId)));
  const partialFillReport = (orderId: string): Promise<void> => {
    const { o, ...event } = fakeFuturesAccount.reportOf(orderId);
    return handleOrderUpdate(stream, wallet.id, profitable({ ...event, o: { ...o, x: 'TRADE', X: 'PARTIALLY_FILLED' } }));
  };
  const accountReport = (): Promise<void> => handleAccountUpdate(stream, wallet.id, {
    e: 'ACCOUNT_UPDATE',
    E: Date.now(),
    T: Date.now(),
    a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: String(fakeFuturesAccount.positionQuantity()), ep: String(ENTRY_PRICE), cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
  } as FuturesAccountUpdate);

  const runResizesDue = async (): Promise<void> => {
    for (const resize of resizesDue.splice(0)) await resize();
  };

  const positionChangedNow = (): void => {
    const readPositions = fakeFuturesAccount.Client.prototype.getPositionsV3;
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockImplementation(async function read(this: InstanceType<typeof fakeFuturesAccount.Client>) {
      return (await readPositions.call(this)).map((position) => ({ ...position, updateTime: Date.now() }));
    });
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    notifications.sent = [];
    resizesDue = [];
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    const stop = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: String(STOP_PRICE), quantity: String(QUANTITY), reduceOnly: 'true',
    });
    stopId = String(stop.algoId);
    fakeFuturesAccount.hold(QUANTITY, ENTRY_PRICE);
    const execution = await createTestTradeExecution({
      userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: String(ENTRY_PRICE), quantity: String(QUANTITY), stopLoss: String(STOP_PRICE), stopLossAlgoId: stopId,
    });
    executionId = execution.id;
    stream.invalidateWalletCache(wallet.id);
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: new USDMClient() });
    vi.spyOn(stream, 'closeResidualPosition');
    vi.spyOn(stream, 'scheduleProtectionResize').mockImplementation((id, walletId, symbol) => {
      resizesDue.push(() => resizeProtection({ ctx: stream, executionId: id, walletId, symbol }));
    });

    const caller = createAuthenticatedCaller(user, session);
    const target = { walletId: wallet.id, symbol: SYMBOL };
    close = {
      'trading.closeTradeExecution': () => caller.trading.closeTradeExecution({ id: executionId }),
      'futuresTrading.closePosition': () => caller.futuresTrading.closePosition(target),
      'futuresTrading.closePositionAndCancelOrders': () => caller.futuresTrading.closePositionAndCancelOrders(target),
    };
  });

  afterEach(async () => {
    await runResizesDue();
    await Promise.all(vi.mocked(stream.closeResidualPosition).mock.results.map((result) => result.value as Promise<void>));
    stream.connections.clear();
    vi.restoreAllMocks();
  });

  describe.each(ROUTES)('%s', (route) => {
    it('closes the rest with one more order, books both parts and only then cancels the stop', async () => {
      const stopsWhenTheOrdersArrive: string[][] = [];
      const lookAtTheStop = async (): Promise<void> => {
        stopsWhenTheOrdersArrive.push(fakeFuturesAccount.workingAlgoIds());
      };
      fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, beforeTheAnswer: lookAtTheStop }, { ...FILLS_THE_REST, beforeTheAnswer: lookAtTheStop });

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
      expect(stopsWhenTheOrdersArrive).toEqual([[stopId], [stopId]]);
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
      expect(notifications.sent.map(({ title }) => title)).toEqual([LEFTOVER_CLOSED]);
      await expectClosedWithBothParts();
    });

    it('books both parts once when every report arrives before the answers', async () => {
      fakeFuturesAccount.planMarketOrders(
        { ...FILLS_IN_PART, beforeTheAnswer: async (orderId) => {
          await partialFillReport(orderId);
          await accountReport();
          await orderReport(orderId);
        } },
        { ...FILLS_THE_REST, beforeTheAnswer: orderReport },
      );

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
      await expectClosedWithBothParts();
    });

    it('books both parts once when every report arrives after the answers', async () => {
      fakeFuturesAccount.planMarketOrders(FILLS_IN_PART, FILLS_THE_REST);
      await close[route]();
      const [firstOrderId, secondOrderId] = [String(Number(fakeFuturesAccount.lastOrderId()) - 1), fakeFuturesAccount.lastOrderId()];

      await partialFillReport(firstOrderId);
      await orderReport(firstOrderId);
      await orderReport(secondOrderId);

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
      await expectClosedWithBothParts();
    });

    it.each([
      ['refused', { refusal: REFUSAL }, LEFT, REFUSAL.message],
      ['filled in part', { fills: 0.001, at: SECOND_PRICE, leaves: 'EXPIRED' }, 0.003, 'The market order was not filled in full'],
    ] satisfies Array<[string, MarketOrderPlan, number, string]>)('keeps the trade open for the rest with a stop of that size when the second order is %s', async (_case, second, rest, reason) => {
      fakeFuturesAccount.planMarketOrders(FILLS_IN_PART, second);

      await close[route]();
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId]);
      await runResizesDue();

      expect(fakeFuturesAccount.marketOrdersReceived()).toHaveLength(2);
      expect(await storedTrade()).toMatchObject({ status: 'open', quantity: rest });
      expect(fakeFuturesAccount.workingProtection()).toEqual([['STOP_MARKET', STOP_PRICE, rest]]);
      expect(notifications.sent.map(({ title }) => title)).toEqual([LEFTOVER_NOT_CLOSED]);
      expect(notifications.sent[0]?.message).toContain(`${rest} was left`);
      expect(notifications.sent[0]?.message).toContain(reason);
    });

    it('sends no second order when the position cannot be read after the first', async () => {
      fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, beforeTheAnswer: async () => {
        vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockRejectedValue(new Error('Service unavailable'));
      } });

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE]);
      expect(await storedTrade()).toMatchObject({ status: 'open', quantity: LEFT });
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId]);
      expect(notifications.sent[0]).toMatchObject({ title: LEFTOVER_NOT_CLOSED, message: expect.stringContaining('Service unavailable') });
    });

    it('sends no second order and closes the trade when the position is already flat', async () => {
      fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, beforeTheAnswer: async () => fakeFuturesAccount.hold(0, 0) });

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE]);
      expect((await storedTrade()).status).toBe('closed');
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
    });

    it('closes the trade when the second order is refused because nothing is left to reduce', async () => {
      fakeFuturesAccount.planMarketOrders(FILLS_IN_PART, { refusal: REDUCE_ONLY_REFUSAL, beforeTheRefusal: () => fakeFuturesAccount.hold(0, 0) });

      await close[route]();

      expect((await storedTrade()).status).toBe('closed');
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
    });

    it.each([
      ['the position is still held', () => undefined],
      ['the position cannot be read again', () => {
        vi.spyOn(fakeFuturesAccount.Client.prototype, 'getPositionsV3').mockRejectedValue(new Error('Service unavailable'));
      }],
    ])('keeps the rest open with its stop when the second order is refused as reduce-only and %s', async (_case, beforeTheRefusal) => {
      fakeFuturesAccount.planMarketOrders(FILLS_IN_PART, { refusal: REDUCE_ONLY_REFUSAL, beforeTheRefusal });

      await close[route]();
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId]);
      await runResizesDue();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
      expect(await storedTrade()).toMatchObject({ status: 'open', quantity: LEFT });
      expect(fakeFuturesAccount.workingProtection()).toEqual([['STOP_MARKET', STOP_PRICE, LEFT]]);
      expect(notifications.sent.map(({ title }) => title)).toEqual([LEFTOVER_NOT_CLOSED]);
      expect(notifications.sent[0]?.message).toContain(REDUCE_ONLY_REFUSAL.message);
    });

    it('asks for no more than the position still holds', async () => {
      fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, beforeTheAnswer: async () => fakeFuturesAccount.hold(0.002, ENTRY_PRICE) }, FILLS_THE_REST);

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, { ...REST_CLOSE, quantity: 0.002 }]);
    });

    it('asks for no more than the first order left when the position grew meanwhile', async () => {
      fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, beforeTheAnswer: async () => fakeFuturesAccount.hold(0.02, ENTRY_PRICE) }, FILLS_THE_REST);

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
    });

    it('finds the second order by its client id when its answer is lost, and sends no third one', async () => {
      fakeFuturesAccount.planMarketOrders(FILLS_IN_PART, { ...FILLS_THE_REST, lostAnswer: LOST_ANSWER });

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
      await expectClosedWithBothParts();
    });

    it('shares both parts among the entries of the side', async () => {
      const second = await createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: String(ENTRY_PRICE), quantity: String(QUANTITY) });
      fakeFuturesAccount.hold(2 * QUANTITY, ENTRY_PRICE);
      fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, fills: 2 * FIRST_FILL }, FILLS_THE_REST);

      await close[route]();

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([{ ...WHOLE_CLOSE, quantity: 2 * QUANTITY }, { ...REST_CLOSE, quantity: 2 * LEFT }]);
      await expectClosedWithBothParts();
      await expectClosedWithBothParts(second.id);
    });

    it('makes a second close wait for the first one to end', async () => {
      let secondClose: Promise<unknown> = Promise.resolve();
      fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, beforeTheAnswer: async () => {
        secondClose = close[route]().catch(() => undefined);
        for (let read = 0; read < READS_WHILE_THE_SECOND_CLOSE_WAITS; read += 1) await storedTrade();
        expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE]);
      } }, FILLS_THE_REST);

      await close[route]();
      await secondClose;

      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
      await expectClosedWithBothParts();
    });

    it('leaves the part to the route when the position sync runs before the answer', async () => {
      positionChangedNow();
      fakeFuturesAccount.planMarketOrders(
        { ...FILLS_IN_PART, beforeTheAnswer: async (orderId) => {
          await positionSyncService.syncWallet(wallet);
          expect(await storedTrade()).toMatchObject({ status: 'open', quantity: QUANTITY, partialProfit: 0 });
          await partialFillReport(orderId);
          await accountReport();
          await positionSyncService.syncWallet(wallet);
          expect(await storedTrade()).toMatchObject({ status: 'open', partialProfit: 0 });
        } },
        FILLS_THE_REST,
      );

      await close[route]();

      await expectClosedWithBothParts();
    });
  });

  it.each(ROUTES)('%s fits the stop of every entry to its share of the rest', async (route) => {
    vi.mocked(stream.scheduleProtectionResize).mockRestore();
    const secondStop = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: String(SECOND_STOP_PRICE), quantity: String(QUANTITY), reduceOnly: 'true',
    });
    await createTestTradeExecution({
      userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: String(ENTRY_PRICE), quantity: String(QUANTITY),
      stopLoss: String(SECOND_STOP_PRICE), stopLossAlgoId: String(secondStop.algoId),
    });
    fakeFuturesAccount.hold(2 * QUANTITY, ENTRY_PRICE);
    fakeFuturesAccount.planMarketOrders({ ...FILLS_IN_PART, fills: 2 * FIRST_FILL }, { refusal: REFUSAL });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    try {
      await close[route]();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      await vi.waitFor(() => expect(fakeFuturesAccount.workingProtection()).toEqual([
        ['STOP_MARKET', SECOND_STOP_PRICE, LEFT],
        ['STOP_MARKET', STOP_PRICE, LEFT],
      ]));
    } finally {
      vi.useRealTimers();
    }
  });

  describe('an entry fee paid in BNB', () => {
    const exitFees = calculateTotalFees(0, FIRST_FILL * FIRST_PRICE + LEFT * SECOND_PRICE, { marketType: 'FUTURES' }).exitFee;
    const readTrade = async () => (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)))[0]!;
    const priceOfBnb = vi.fn<(request: { startTime: number }) => Promise<unknown>>();

    beforeEach(async () => {
      forgetCommissionPrices();
      Object.assign(fakeFuturesAccount.Client.prototype, { getKlines: priceOfBnb });
      await getTestDatabase().update(tradeExecutions).set({ entryFee: String(ENTRY_FEE_IN_BNB), commissionAsset: 'BNB' }).where(eq(tradeExecutions.id, executionId));
      fakeFuturesAccount.planMarketOrders(FILLS_IN_PART, FILLS_THE_REST);
    });

    afterEach(() => {
      Reflect.deleteProperty(fakeFuturesAccount.Client.prototype, 'getKlines');
    });

    it('is taken once from the profit of both parts, in USDT', async () => {
      priceOfBnb.mockImplementation(async ({ startTime }) => [[startTime, '1', '1', '1', String(BNB_PRICE)]]);

      await close['trading.closeTradeExecution']();

      const trade = await readTrade();
      expect(trade).toMatchObject({ status: 'closed', commissionAsset: 'USDT' });
      expect(parseFloat(trade.entryFee ?? '0')).toBeCloseTo(ENTRY_FEE_IN_USDT, CENTS);
      expect(parseFloat(trade.pnl ?? '0')).toBeCloseTo(PROFIT_OF_BOTH_PARTS - ENTRY_FEE_IN_USDT - exitFees, CENTS);
    });

    it('does not hold the close back while the price does not answer', async () => {
      let answer: (candles: unknown) => void = (_candles) => undefined;
      priceOfBnb.mockReturnValue(new Promise((resolve) => { answer = resolve; }));

      await close['trading.closeTradeExecution']();
      const trade = await readTrade();
      answer([]);

      expect(trade).toMatchObject({ status: 'closed', commissionAsset: 'USDT' });
      const estimate = calculateTotalFees(ENTRY_PRICE * QUANTITY, 0, { marketType: 'FUTURES' }).entryFee;
      expect(parseFloat(trade.entryFee ?? '0')).toBeCloseTo(estimate, CENTS);
    });
  });

  describe('an order the exchange does not confirm', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const waitForAllTheReads = async (closing: Promise<unknown>): Promise<unknown> => {
      const settled = closing.then(() => null, (error: unknown) => error);
      let isSettled = false;
      void settled.then(() => { isSettled = true; });
      while (!isSettled) await vi.advanceTimersByTimeAsync(EXCHANGE_SETTLEMENT.READ_INTERVAL_MS);
      return settled;
    };

    it.each(ROUTES)('%s keeps the trade and its stop, and the stream books the close that is reported later', async (route) => {
      fakeFuturesAccount.planMarketOrders({ fills: 0, leaves: 'NEW' });

      const error = await waitForAllTheReads(close[route]());

      expect(String(error)).toContain('The exchange did not confirm the close, so the trade stays open with its protection.');
      expect(await storedTrade()).toMatchObject({ status: 'open', quantity: QUANTITY });
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId]);

      vi.useRealTimers();
      await handleOrderUpdate(stream, wallet.id, profitable(fakeFuturesAccount.fill(fakeFuturesAccount.lastOrderId(), QUANTITY, FIRST_PRICE)));
      await vi.waitFor(() => expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]));
      expect(await storedTrade()).toMatchObject({ status: 'closed', exitPrice: FIRST_PRICE });
      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE]);
    });

    it.each(ROUTES)('%s keeps the rest open with its stop when it is the second order', async (route) => {
      fakeFuturesAccount.planMarketOrders(FILLS_IN_PART, { fills: 0, leaves: 'NEW' });

      expect(await waitForAllTheReads(close[route]())).toBeNull();

      expect(await storedTrade()).toMatchObject({ status: 'open', quantity: LEFT });
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId]);
      expect(fakeFuturesAccount.marketOrdersReceived()).toEqual([WHOLE_CLOSE, REST_CLOSE]);
      expect(notifications.sent[0]).toMatchObject({ title: LEFTOVER_NOT_CLOSED, message: expect.stringContaining('The exchange did not confirm the order that closes it') });
    });
  });
});
