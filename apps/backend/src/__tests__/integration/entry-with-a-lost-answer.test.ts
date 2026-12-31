import { USDMClient, type WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

interface Shown {
  event: string;
  status: unknown;
  rowRead: Promise<unknown>;
}

const { shown, alerts, readRowOf } = vi.hoisted(() => ({ shown: [] as Shown[], alerts: [] as unknown[], readRowOf: { current: async (_event: string, _payload: unknown): Promise<unknown> => undefined } }));

vi.mock('../../services/websocket', async (importOriginal) => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (typeof property !== 'string' || !property.startsWith('emit')) return undefined;
      return (_walletId: string, payload: { status?: unknown }) => {
        if (property === 'emitRiskAlert') alerts.push(payload);
        if (!['emitOrderCreated', 'emitPositionUpdate'].includes(property)) return;
        shown.push({ event: property, status: payload.status, rowRead: readRowOf.current(property, payload) });
      };
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

import { binanceFuturesUserStreamService as stream } from '../../services/binance/binance-futures-user-stream';
import { PENDING_GRACE_PERIOD_MS } from '../../services/audit/audit-types';
import { OrderSyncService } from '../../services/order-sync/order-sync';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { runStartupAudit } from '../../services/startup-audit';
import { ABSENCE_IS_CERTAIN_AFTER_MS, confirmEntriesInDoubt } from '../../services/trading/confirm-entry-in-doubt';
import { SUBMIT_OUTCOME_LOOKUP } from '../../services/trading/submit-outcome-recovery';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAlgoOrderUpdate } from '../../services/user-stream/types';
import { __resetWriteOpMutexForTests } from '../../services/executions/write-op-mutex';

const SYMBOL = 'BTCUSDT';
const QUANTITY = 0.01;
const STOP_LOSS = 48_000;
const TAKE_PROFIT = 53_000;
const LIMIT_PRICE = 49_500;
const TRIGGER_PRICE = 50_500;
const MOVED_PRICE = 49_400;
const MOVED_TRIGGER_PRICE = 50_600;
const DRAGGED_TARGET = 54_000;
const MAY_HAVE_BEEN_PLACED = 'Binance did not confirm this order. It may have been placed. Check your orders and positions on Binance before you send it again.';
const REVERSE_MAY_BE_OPEN = 'The position was closed. Binance did not confirm the new one, and it may be open. Check Binance before you try again.';
const LOST_ANSWER = Object.assign(new Error('Timeout waiting for response from backend server.'), { code: -1007 });
const PROTECTION_MOVE_LIMIT_MS = 5_000;
const PROTECTION = [['STOP_MARKET', STOP_LOSS, QUANTITY], ['TAKE_PROFIT_MARKET', TAKE_PROFIT, QUANTITY]];

type Call = 'submitNewOrder' | 'submitNewAlgoOrder';
type EntryType = 'MARKET' | 'LIMIT' | 'STOP_MARKET';

describe('an entry of a live futures wallet whose answer is lost', () => {
  let wallet: Wallet;
  let caller: TestCaller;
  let isUnreadable: boolean;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    __resetWriteOpMutexForTests();
    alerts.length = 0;
    const { user, session } = await createAuthenticatedUser();
    caller = createAuthenticatedCaller(user, session);
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: new USDMClient() });

    readRowOf.current = async (event, payload) => {
      const { id, orderId } = payload as { id: string; orderId: string };
      if (event === 'emitOrderCreated') return (await readOrders()).find((order) => order.orderId === orderId)?.status;
      return (await readTrades()).find((trade) => trade.id === id)?.status;
    };
    isUnreadable = false;
    for (const lookup of ['getOrder', 'getAlgoOrder'] as const) {
      const read = fakeFuturesAccount.Client.prototype[lookup] as (...params: unknown[]) => Promise<unknown>;
      vi.spyOn(fakeFuturesAccount.Client.prototype, lookup).mockImplementation(async function (this: unknown, ...params: unknown[]) {
        if (isUnreadable) throw LOST_ANSWER;
        return read.apply(this, params) as never;
      });
    }
  });

  afterEach(() => {
    stream.stop();
    vi.restoreAllMocks();
  });

  const loseTheAnswerOf = (call: Call, { arrives, after = 0 }: { arrives: boolean; after?: number }): void => {
    const submit = fakeFuturesAccount.Client.prototype[call] as (...params: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(fakeFuturesAccount.Client.prototype, call);
    for (let answered = 0; answered < after; answered += 1) {
      spy.mockImplementationOnce(function (this: unknown, ...params: unknown[]) { return submit.apply(this, params) as never; });
    }
    spy.mockImplementationOnce(async function (this: unknown, ...params: unknown[]) {
      if (arrives) await submit.apply(this, params);
      isUnreadable = true;
      throw LOST_ANSWER;
    });
  };

  const callOf = (type: EntryType): Call => (type === 'STOP_MARKET' ? 'submitNewAlgoOrder' : 'submitNewOrder');
  const ticketOf = (type: EntryType) => ({
    walletId: wallet.id, symbol: SYMBOL, side: 'BUY' as const, type, quantity: String(QUANTITY),
    stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT),
    ...(type === 'LIMIT' ? { price: String(LIMIT_PRICE) } : {}),
    ...(type === 'STOP_MARKET' ? { stopPrice: String(TRIGGER_PRICE) } : {}),
  });
  const routes = {
    'futuresTrading.createOrder': (type: EntryType): Promise<unknown> => caller.futuresTrading.createOrder(ticketOf(type)),
    'trading.createOrder': (type: EntryType): Promise<unknown> => caller.trading.createOrder({ ...ticketOf(type), marketType: 'FUTURES' }),
  };
  type Route = keyof typeof routes;
  const routeNames = Object.keys(routes) as Route[];
  const everyEntry = routeNames.flatMap((route) => (['MARKET', 'LIMIT', 'STOP_MARKET'] as const).map((type): [Route, EntryType] => [route, type]));

  const enterInDoubt = async (type: EntryType = 'MARKET', { route = 'trading.createOrder', arrives = true }: { route?: Route; arrives?: boolean } = {}) => {
    loseTheAnswerOf(callOf(type), { arrives });
    await expect(routes[route](type)).rejects.toThrow(MAY_HAVE_BEEN_PLACED);
  };

  const readTrades = (): Promise<TradeExecution[]> => getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
  const readOrders = () => getTestDatabase().select().from(orders).where(eq(orders.walletId, wallet.id));
  const shownDuring = async (work: () => Promise<unknown>): Promise<Array<[event: string, status: unknown, rowStatus: unknown]>> => {
    shown.length = 0;
    await work();
    return Promise.all(shown.map(async ({ event, status, rowRead }): Promise<[string, unknown, unknown]> => [event, status, await rowRead]));
  };
  const ORDER_SHOWN = ['emitOrderCreated', 'NEW', 'NEW'];
  const RESTING_ENTRY_SHOWN = ['emitPositionUpdate', 'pending', 'pending'];
  const letTimePass = () => getTestDatabase().update(orders).set({ time: Date.now() - ABSENCE_IS_CERTAIN_AFTER_MS });
  const restingOrders = () => new fakeFuturesAccount.Client().getAllOpenOrders();
  const everyOrderOnTheExchange = async () => (await new fakeFuturesAccount.Client().getAllOrders()).length + fakeFuturesAccount.algoOrdersSubmitted();

  const algoReport = async (algoId: string, status: FuturesAlgoOrderUpdate['o']['X']): Promise<FuturesAlgoOrderUpdate> => {
    isUnreadable = false;
    const { clientAlgoId, symbol, side, quantity, triggerPrice } = await new fakeFuturesAccount.Client().getAlgoOrder({ algoId: Number(algoId) });
    const hasFilled = status === 'FINISHED';
    return {
      e: 'ALGO_UPDATE', E: Date.now(), T: Date.now(),
      o: {
        aid: Number(algoId), caid: clientAlgoId, at: 'CONDITIONAL', s: symbol, S: side, o: 'STOP_MARKET', ps: 'BOTH', f: 'GTC', q: quantity, X: status,
        ai: ['TRIGGERED', 'FINISHED'].includes(status) ? fakeFuturesAccount.lastOrderId() : '', ap: hasFilled ? String(triggerPrice) : '0', aq: hasFilled ? quantity : '0',
        tp: String(triggerPrice), p: '0', wt: 'MARK_PRICE', R: false, cp: false, pP: false,
      },
    };
  };
  const auditFindsOneEntry = async (): Promise<void> => {
    expect(await runStartupAudit({ walletId: wallet.id, feesRateMs: 0 })).toMatchObject([{ fixed: 1, errors: [] }]);
  };

  const confirmNow = async (): Promise<void> => {
    isUnreadable = false;
    await confirmEntriesInDoubt();
  };

  it.each(everyEntry)('%s %s says that the order may have been placed, sends it once and opens no trade yet', async (route, type) => {
    await enterInDoubt(type, { route });

    expect(await everyOrderOnTheExchange()).toBe(1);
    expect(await readTrades()).toEqual([]);
    expect(await caller.trading.getOrders({ walletId: wallet.id })).toEqual([]);
  });

  it.each(routeNames)('%s MARKET places the stop and the target once the order is found', async (route) => {
    await enterInDoubt('MARKET', { route });

    await confirmNow();

    expect(await readTrades()).toMatchObject([{ status: 'open', side: 'LONG', entryOrderId: fakeFuturesAccount.lastOrderId() }]);
    expect(fakeFuturesAccount.workingProtection()).toEqual(PROTECTION);
    expect(await readOrders()).toMatchObject([{ orderId: fakeFuturesAccount.lastOrderId(), status: 'FILLED' }]);
  });

  it.each(routeNames)('%s LIMIT waits for its fill with the levels of the ticket once the order is found', async (route) => {
    await enterInDoubt('LIMIT', { route });

    await confirmNow();

    const orderId = fakeFuturesAccount.lastOrderId();
    const [pending] = await readTrades();
    expect(pending).toMatchObject({ status: 'pending', entryOrderId: orderId, leverage: 10 });
    expect([Number(pending?.stopLoss), Number(pending?.takeProfit)]).toEqual([STOP_LOSS, TAKE_PROFIT]);

    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, QUANTITY, LIMIT_PRICE));
    expect(await readTrades()).toMatchObject([{ status: 'open' }]);
    expect(fakeFuturesAccount.workingProtection()).toEqual(PROTECTION);
  });

  it.each(routeNames)('%s STOP_MARKET waits for its trigger with the levels of the ticket once the order is found', async (route) => {
    await enterInDoubt('STOP_MARKET', { route });

    await confirmNow();

    const [algoId] = fakeFuturesAccount.workingAlgoIds();
    const [pending] = await readTrades();
    expect(pending).toMatchObject({ status: 'pending', entryOrderId: algoId, entryOrderType: 'STOP_MARKET' });
    expect([Number(pending?.stopLoss), Number(pending?.takeProfit)]).toEqual([STOP_LOSS, TAKE_PROFIT]);
  });

  it('places the stop and the target from the report of the stream, and the later check changes nothing', async () => {
    await enterInDoubt();
    isUnreadable = false;

    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.reportOf(fakeFuturesAccount.lastOrderId()));
    await confirmEntriesInDoubt();

    expect(await readTrades()).toMatchObject([{ status: 'open' }]);
    expect(fakeFuturesAccount.workingProtection()).toEqual(PROTECTION);
  });

  it('gives the levels to the position that position sync adopted before the order was found', async () => {
    await enterInDoubt();
    await positionSyncService.syncWallet(wallet);
    expect(await readTrades()).toMatchObject([{ status: 'open' }]);

    await confirmNow();

    const trades = await readTrades();
    expect(trades.map(({ status, quantity }) => [status, Number(quantity)])).toEqual([['open', QUANTITY]]);
    await vi.waitFor(() => expect(fakeFuturesAccount.workingProtection()).toEqual(PROTECTION), { timeout: PROTECTION_MOVE_LIMIT_MS });
    await vi.waitFor(async () => expect((await readTrades()).map(({ stopLoss }) => Number(stopLoss))).toEqual([STOP_LOSS]));
  });

  it('places the levels of an INDEPENDENT ticket too', async () => {
    loseTheAnswerOf('submitNewOrder', { arrives: true });
    await expect(caller.trading.createOrder({ ...ticketOf('MARKET'), marketType: 'FUTURES', protectionMode: 'INDEPENDENT' })).rejects.toThrow(MAY_HAVE_BEEN_PLACED);

    await confirmNow();

    expect(fakeFuturesAccount.workingProtection()).toEqual(PROTECTION);
  });

  it('opens no trade for a position that is already closed when the order is found', async () => {
    await enterInDoubt();
    fakeFuturesAccount.closeOnTheExchange();

    await confirmNow();
    expect(await readOrders()).toMatchObject([{ status: 'UNCONFIRMED' }]);
    await letTimePass();
    await confirmNow();

    expect(await readTrades()).toEqual([]);
    expect(fakeFuturesAccount.workingProtection()).toEqual([]);
    expect(await readOrders()).toEqual([]);
  });

  it('keeps the levels while the exchange cannot be read, and forgets an order that never arrived only after a while', async () => {
    await enterInDoubt('LIMIT', { arrives: false });
    await letTimePass();
    await confirmEntriesInDoubt();
    expect(await readOrders()).toHaveLength(1);

    await getTestDatabase().update(orders).set({ time: Date.now() });
    await confirmNow();
    expect(await readOrders()).toHaveLength(1);

    await letTimePass();
    await confirmEntriesInDoubt();
    expect(await readOrders()).toEqual([]);
    expect(await readTrades()).toEqual([]);
  });

  it('reports an order that the exchange says it never got as failed, and keeps nothing', async () => {
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'submitNewOrder').mockRejectedValueOnce(LOST_ANSWER);

    await expect(routes['trading.createOrder']('LIMIT')).rejects.toThrow(LOST_ANSWER.message);

    expect(await readOrders()).toEqual([]);
  });

  describe.each([
    { side: 'BUY', held: 'LONG', stopLoss: 48_000, takeProfit: 53_000, ownStop: 47_500, limitPrice: LIMIT_PRICE },
    { side: 'SELL', held: 'SHORT', stopLoss: 52_000, takeProfit: 47_000, ownStop: 52_500, limitPrice: 50_600 },
  ] as const)('and the position held when it is found ($held)', ({ side, held, stopLoss, takeProfit, ownStop, limitPrice }) => {
    const exchange = new fakeFuturesAccount.Client();
    const levelsOf = (stop: number, target: number, quantity = QUANTITY) => [['STOP_MARKET', stop, quantity], ['TAKE_PROFIT_MARKET', target, quantity]];
    const ticket = (type: EntryType) => ({
      ...ticketOf(type), side, marketType: 'FUTURES' as const, stopLoss: String(stopLoss), takeProfit: String(takeProfit),
      ...(type === 'LIMIT' ? { price: String(limitPrice) } : {}),
    });
    const sendInDoubt = async (type: EntryType): Promise<void> => {
      loseTheAnswerOf(callOf(type), { arrives: true });
      await expect(caller.trading.createOrder(ticket(type))).rejects.toThrow(MAY_HAVE_BEEN_PLACED);
    };
    const replaceThePositionByHand = async (): Promise<void> => {
      fakeFuturesAccount.closeOnTheExchange();
      await exchange.submitNewOrder({ symbol: SYMBOL, side, type: 'MARKET', quantity: QUANTITY });
      await positionSyncService.syncWallet(wallet);
    };

    it.each(['MARKET', 'STOP_MARKET'] as const)('a %s entry whose position was closed gives nothing to the next one', async (type) => {
      await sendInDoubt(type);
      if (type === 'STOP_MARKET') fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);
      await replaceThePositionByHand();
      await letTimePass();
      const moveLevels = vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate');

      await confirmNow();

      expect(moveLevels).not.toHaveBeenCalled();
      const trades = await readTrades();
      expect(trades).toMatchObject([{ status: 'open', side: held, stopLoss: null, takeProfit: null }]);
      expect(Number(trades[0]?.quantity)).toBe(QUANTITY);
      expect(fakeFuturesAccount.workingProtection()).toEqual([]);
      expect(await readOrders()).toEqual([]);
    });

    it('a triggered entry that opened it waits for its fill with its levels', async () => {
      await sendInDoubt('STOP_MARKET');
      const algoId = fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);

      await confirmNow();

      const [pending] = await readTrades();
      expect(pending).toMatchObject({ status: 'pending', side: held, entryOrderId: algoId });
      expect([Number(pending?.stopLoss), Number(pending?.takeProfit)]).toEqual([stopLoss, takeProfit]);
    });

    it('stays in doubt while the trades of the account cannot be read', async () => {
      await sendInDoubt('MARKET');
      await letTimePass();
      const unread = vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAccountTrades').mockRejectedValue(LOST_ANSWER);

      await confirmNow();
      expect(await readOrders()).toMatchObject([{ status: 'UNCONFIRMED' }]);
      expect(await readTrades()).toEqual([]);

      unread.mockRestore();
      await confirmNow();
      expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(stopLoss, takeProfit));
    });

    it('stays in doubt when the position changes while the entry is being placed in it, and is settled once it is steady', async () => {
      await sendInDoubt('MARKET');
      await letTimePass();
      fakeFuturesAccount.planPositionReads({}, {
        beforeTheAnswer: async () => { await exchange.submitNewOrder({ symbol: SYMBOL, side, type: 'MARKET', quantity: QUANTITY }); },
      });

      await confirmNow();

      expect(fakeFuturesAccount.positionQuantity()).toBe(2 * QUANTITY);
      expect(await readOrders()).toMatchObject([{ status: 'UNCONFIRMED' }]);
      expect(await readTrades()).toEqual([]);
      expect(fakeFuturesAccount.workingProtection()).toEqual([]);

      await confirmNow();

      const [trade, ...others] = await readTrades();
      expect(others).toEqual([]);
      expect(trade).toMatchObject({ status: 'open', side: held });
      expect([Number(trade?.stopLoss), Number(trade?.takeProfit)]).toEqual([stopLoss, takeProfit]);
      expect(fakeFuturesAccount.workingProtection().map(([type, price]) => [type, price])).toEqual([['STOP_MARKET', stopLoss], ['TAKE_PROFIT_MARKET', takeProfit]]);
      expect((await readOrders()).map(({ status }) => status)).toEqual(['FILLED']);
    });

    it('keeps the stop that was set by hand on the adopted position, and places only the target', async () => {
      await sendInDoubt('MARKET');
      await positionSyncService.syncWallet(wallet);
      const [adopted] = await readTrades();
      await caller.trading.updateTradeExecutionSLTP({ id: adopted!.id, stopLoss: ownStop });

      await confirmNow();

      await vi.waitFor(() => expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(ownStop, takeProfit)), { timeout: PROTECTION_MOVE_LIMIT_MS });
    });

    describe('after the audit gave its order a trade without levels', () => {
      const auditTheWallet = async (): Promise<TradeExecution> => {
        await auditFindsOneEntry();
        const trades = await readTrades();
        expect(trades).toMatchObject([{ status: 'pending', side: held, stopLoss: null, takeProfit: null }]);
        return trades[0]!;
      };
      const triggerTheEntry = async (): Promise<void> => {
        const algoId = fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);
        await handleAlgoOrderUpdate(stream, wallet.id, await algoReport(algoId, 'TRIGGERED'));
        await handleAlgoOrderUpdate(stream, wallet.id, await algoReport(algoId, 'FINISHED'));
      };
      const fillTheEntry = async (type: 'LIMIT' | 'STOP_MARKET'): Promise<void> => {
        if (type === 'STOP_MARKET') return triggerTheEntry();
        await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(fakeFuturesAccount.lastOrderId(), QUANTITY, limitPrice));
      };
      const levelsOnTheRow = async () => (await readTrades()).map((trade) => [trade.status, Number(trade.stopLoss), Number(trade.takeProfit), Number(trade.originalStopLoss)]);
      const intentsOnTheOrder = async () => (await readOrders()).map((order) => [order.orderId, order.status, order.protectionMode, Number(order.stopLossIntent), Number(order.takeProfitIntent)]);

      it.each(['LIMIT', 'STOP_MARKET'] as const)('a %s entry gets the levels of its ticket, and they are placed when it fills', async (type) => {
        await sendInDoubt(type);
        const { id, entryOrderId } = await auditTheWallet();

        await confirmNow();

        expect(await levelsOnTheRow()).toEqual([['pending', stopLoss, takeProfit, stopLoss]]);
        expect(await intentsOnTheOrder()).toEqual([[entryOrderId, 'NEW', 'OCO', stopLoss, takeProfit]]);
        await fillTheEntry(type);
        expect(await readTrades()).toMatchObject([{ id, status: 'open' }]);
        expect(await levelsOnTheRow()).toEqual([['open', stopLoss, takeProfit, stopLoss]]);
        expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(stopLoss, takeProfit));
      });

      it.each(['LIMIT', 'STOP_MARKET'] as const)('a %s entry keeps the stop set by hand and gets the target of its ticket', async (type) => {
        await sendInDoubt(type);
        const { id, entryOrderId } = await auditTheWallet();
        await caller.trading.updateTradeExecutionSLTP({ id, stopLoss: ownStop });

        await confirmNow();

        expect(await intentsOnTheOrder()).toEqual([[entryOrderId, 'NEW', 'OCO', ownStop, takeProfit]]);
        await fillTheEntry(type);
        expect(await levelsOnTheRow()).toEqual([['open', ownStop, takeProfit, ownStop]]);
        expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(ownStop, takeProfit));
      });

      it.each([
        { setByHand: 'nothing', stopSetByHand: undefined },
        { setByHand: 'the stop', stopSetByHand: ownStop },
      ])('an INDEPENDENT entry with $setByHand set by hand gets one stop and one target', async ({ stopSetByHand }) => {
        loseTheAnswerOf('submitNewOrder', { arrives: true });
        await expect(caller.trading.createOrder({ ...ticket('LIMIT'), protectionMode: 'INDEPENDENT' })).rejects.toThrow(MAY_HAVE_BEEN_PLACED);
        const { id } = await auditTheWallet();
        if (stopSetByHand) await caller.trading.updateTradeExecutionSLTP({ id, stopLoss: stopSetByHand });

        await confirmNow();

        expect(await readOrders()).toMatchObject([{ protectionMode: 'INDEPENDENT' }]);
        expect(await readTrades()).toMatchObject([{ takeProfit: null }]);
        await fillTheEntry('LIMIT');
        expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(stopSetByHand ?? stopLoss, takeProfit));
      });
    });

    describe('and the stream reports it before the check', () => {
      const expectOneProtectedTrade = async (orderId: string): Promise<void> => {
        const trades = await readTrades();
        expect(trades.map((trade) => [trade.status, trade.side, trade.entryOrderId, Number(trade.quantity), Number(trade.stopLoss), Number(trade.takeProfit), Number(trade.originalStopLoss)]))
          .toEqual([['open', held, orderId, QUANTITY, stopLoss, takeProfit, stopLoss]]);
        expect((await readOrders()).map((order) => [order.orderId, Number(order.stopLossIntent), Number(order.takeProfitIntent)])).toEqual([[orderId, stopLoss, takeProfit]]);
        expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(stopLoss, takeProfit));
      };

      describe.each([{ audit: 'after the audit', isAudited: true }, { audit: 'with no audit', isAudited: false }])('$audit', ({ isAudited }) => {
        const sendConditional = async (): Promise<string> => {
          await sendInDoubt('STOP_MARKET');
          if (isAudited) await auditFindsOneEntry();
          return fakeFuturesAccount.workingAlgoIds()[0]!;
        };

        it.each(['trigger', 'fill'] as const)('a conditional entry whose %s is reported first opens once with its levels', async (first) => {
          const algoId = await sendConditional();
          fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);
          const triggered = await algoReport(algoId, 'TRIGGERED');
          const reports = {
            trigger: () => handleAlgoOrderUpdate(stream, wallet.id, triggered),
            fill: () => handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.reportOfTheLastOrder()),
          };

          await reports[first]();
          await reports[first === 'fill' ? 'trigger' : 'fill']();
          await handleAlgoOrderUpdate(stream, wallet.id, await algoReport(algoId, 'FINISHED'));
          await letTimePass();
          await confirmNow();

          await expectOneProtectedTrade(algoId);
          expect(await readOrders()).toMatchObject([{ status: 'FILLED' }]);
          expect(alerts).toEqual([]);
        });

        it.each(['NEW', 'TRIGGERING'] as const)('a conditional entry reported as %s waits with its levels, and a second report changes nothing', async (status) => {
          const algoId = await sendConditional();
          await handleAlgoOrderUpdate(stream, wallet.id, await algoReport(algoId, status));
          const [trades, rows] = [await readTrades(), await readOrders()];

          await handleAlgoOrderUpdate(stream, wallet.id, await algoReport(algoId, status));
          await confirmNow();

          expect(trades.map((trade) => [trade.status, trade.entryOrderId, Number(trade.stopLoss), Number(trade.takeProfit)])).toEqual([['pending', algoId, stopLoss, takeProfit]]);
          expect(rows).toMatchObject([{ orderId: algoId, status: 'NEW' }]);
          expect([await readTrades(), await readOrders()]).toEqual([trades, rows]);
        });

        it.each(['CANCELED', 'EXPIRED', 'REJECTED'] as const)('a conditional entry reported as %s leaves no trade waiting', async (status) => {
          const algoId = await sendConditional();
          const report = await algoReport(algoId, status);
          await exchange.cancelAlgoOrder({ algoId: Number(algoId) });

          await handleAlgoOrderUpdate(stream, wallet.id, report);
          await letTimePass();
          await confirmNow();
          await getTestDatabase().update(tradeExecutions).set({ createdAt: new Date(Date.now() - 2 * PENDING_GRACE_PERIOD_MS) });
          await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });

          expect((await readTrades()).map((trade) => trade.status)).toEqual(isAudited ? ['cancelled'] : []);
          expect((await readOrders()).filter((order) => order.orderId !== algoId)).toEqual([]);
          expect(fakeFuturesAccount.workingProtection()).toEqual([]);
          expect(alerts).toHaveLength(isAudited && status !== 'CANCELED' ? 1 : 0);
        });
      });

      it('a LIMIT entry filled after the audit opens once with its levels', async () => {
        await sendInDoubt('LIMIT');
        await auditFindsOneEntry();
        isUnreadable = false;
        const orderId = fakeFuturesAccount.lastOrderId();

        await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, QUANTITY, limitPrice));
        await letTimePass();
        await confirmNow();

        await expectOneProtectedTrade(orderId);
      });

      it('a report of another conditional order changes nothing', async () => {
        await sendInDoubt('STOP_MARKET');
        const report = await algoReport(fakeFuturesAccount.workingAlgoIds()[0]!, 'NEW');
        const before = await readOrders();

        await handleAlgoOrderUpdate(stream, wallet.id, { ...report, o: { ...report.o, aid: 1, caid: 'placed-by-hand' } });

        expect(await readOrders()).toEqual(before);
        expect(await readTrades()).toEqual([]);
      });
    });

    it('an add to a position that was already open moves its levels', async () => {
      await caller.trading.createOrder({ ...ticket('MARKET'), stopLoss: String(ownStop) });
      expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(ownStop, takeProfit));
      await sendInDoubt('MARKET');

      await confirmNow();

      await vi.waitFor(() => expect(fakeFuturesAccount.workingProtection()).toEqual(levelsOf(stopLoss, takeProfit, 2 * QUANTITY)), { timeout: PROTECTION_MOVE_LIMIT_MS });
      expect(await readTrades()).toMatchObject([{ status: 'open', side: held }]);
    });
  });

  describe('on the screen', () => {
    it.each(['LIMIT', 'STOP_MARKET'] as const)('a resting %s entry found by the check shows once, with its trade', async (type) => {
      await enterInDoubt(type);

      expect(await shownDuring(confirmNow)).toEqual([ORDER_SHOWN, RESTING_ENTRY_SHOWN]);
      expect(await shownDuring(confirmNow)).toEqual([]);
    });

    it('a resting entry reported by the stream shows once, with its trade', async () => {
      await enterInDoubt('LIMIT');
      isUnreadable = false;
      const orderId = fakeFuturesAccount.lastOrderId();
      const report = fakeFuturesAccount.reportOf(orderId);
      report.o.x = 'NEW';

      expect(await shownDuring(async () => {
        await handleOrderUpdate(stream, wallet.id, report);
        await confirmEntriesInDoubt();
      })).toEqual([ORDER_SHOWN, RESTING_ENTRY_SHOWN]);
    });

    it.each(['check', 'stream'] as const)('an executed entry found by the %s shows its order once and its trade only as open', async (finder) => {
      await enterInDoubt();
      isUnreadable = false;

      const events = await shownDuring(() => finder === 'check'
        ? confirmEntriesInDoubt()
        : handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.reportOf(fakeFuturesAccount.lastOrderId())));

      expect(events.filter(([event]) => event === 'emitOrderCreated')).toHaveLength(1);
      const tradeStatuses = events.filter(([event]) => event === 'emitPositionUpdate').map(([, status]) => status);
      expect(tradeStatuses).toContain('open');
      expect(tradeStatuses).not.toContain('pending');
    });

    it('an entry that reduces an open trade shows only its order', async () => {
      await enterInDoubt('LIMIT');
      await createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'SHORT', entryPrice: '50000', quantity: '0.02', marketType: 'FUTURES' });

      expect(await shownDuring(confirmNow)).toEqual([ORDER_SHOWN]);
      expect(await readOrders()).toMatchObject([{ reduceOnly: true }]);
    });

    it('an entry that never arrived leaves nothing', async () => {
      await enterInDoubt('LIMIT', { arrives: false });
      await letTimePass();

      expect(await shownDuring(confirmNow)).toEqual([]);
      expect(await caller.trading.getOrders({ walletId: wallet.id })).toEqual([]);
    });
  });

  describe('when a resting entry is moved', () => {
    const cleanupOfTheSymbol = async (): Promise<void> => {
      await getTestDatabase().delete(tradeExecutions);
      await getTestDatabase().delete(orders);
      fakeFuturesAccount.reset();
    };
    const moveInDoubt = async ({ arrives }: { arrives: boolean }): Promise<TradeExecution> => {
      await routes['trading.createOrder']('LIMIT');
      const [entry] = await readTrades();
      loseTheAnswerOf('submitNewOrder', { arrives });
      await expect(caller.trading.updatePendingEntry({ id: entry!.id, newPrice: MOVED_PRICE })).rejects.toThrow(MAY_HAVE_BEEN_PLACED);
      return entry!;
    };

    it('keeps the entry and gives it the new order once that order is found', async () => {
      const entry = await moveInDoubt({ arrives: true });
      expect(await readTrades()).toMatchObject([{ id: entry.id, status: 'pending', entryOrderId: null }]);

      await confirmNow();

      const orderId = fakeFuturesAccount.lastOrderId();
      expect(await readTrades()).toMatchObject([{ id: entry.id, status: 'pending', entryOrderId: orderId }]);
      await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, QUANTITY, MOVED_PRICE));
      expect(fakeFuturesAccount.workingProtection()).toEqual(PROTECTION);
    });

    it('gives a moved conditional entry its new order when the stream reports the trigger first', async () => {
      await routes['trading.createOrder']('STOP_MARKET');
      const [entry] = await readTrades();
      loseTheAnswerOf('submitNewAlgoOrder', { arrives: true });
      await expect(caller.trading.updatePendingEntry({ id: entry!.id, newPrice: MOVED_TRIGGER_PRICE })).rejects.toThrow(MAY_HAVE_BEEN_PLACED);
      const algoId = fakeFuturesAccount.triggerConditionalEntry(MOVED_TRIGGER_PRICE);

      await handleAlgoOrderUpdate(stream, wallet.id, await algoReport(algoId, 'TRIGGERED'));
      await letTimePass();
      await confirmNow();

      expect(await readTrades()).toMatchObject([{ id: entry!.id, status: 'open', entryOrderId: algoId }]);
      expect(fakeFuturesAccount.workingProtection()).toEqual(PROTECTION);
    });

    it('keeps the stop removed and the target dragged while it was in doubt, also when it fills', async () => {
      const { id } = await moveInDoubt({ arrives: true });
      await caller.trading.cancelIndividualProtectionOrder({ executionIds: [id], type: 'stopLoss' });
      await caller.trading.updateTradeExecutionSLTP({ id, takeProfit: DRAGGED_TARGET });

      await confirmNow();

      const orderId = fakeFuturesAccount.lastOrderId();
      const [entry] = await readTrades();
      const order = (await readOrders()).find((row) => row.orderId === orderId);
      expect([entry?.stopLoss, Number(entry?.takeProfit)]).toEqual([null, DRAGGED_TARGET]);
      expect([order?.stopLossIntent, Number(order?.takeProfitIntent)]).toEqual([null, DRAGGED_TARGET]);
      await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, QUANTITY, MOVED_PRICE));
      expect(fakeFuturesAccount.workingProtection()).toEqual([['TAKE_PROFIT_MARKET', DRAGGED_TARGET, QUANTITY]]);
    });

    it.each(['check', 'stream'] as const)('cancels the new order found by the %s when the entry is gone, and tries again after a refusal', async (finder) => {
      const { id } = await moveInDoubt({ arrives: true });
      await getTestDatabase().update(tradeExecutions).set({ status: 'cancelled' }).where(eq(tradeExecutions.id, id));
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockRejectedValueOnce({ code: -4000, message: 'Refused by the exchange.' });
      if (finder === 'stream') {
        const report = fakeFuturesAccount.reportOf(fakeFuturesAccount.lastOrderId());
        report.o.x = 'NEW';
        await handleOrderUpdate(stream, wallet.id, report);
      }

      await confirmNow();
      expect(await restingOrders()).toHaveLength(1);

      await confirmNow();
      expect(await restingOrders()).toEqual([]);
      expect((await readOrders()).find(({ orderId }) => orderId === fakeFuturesAccount.lastOrderId())?.status).toBe('CANCELED');
    });

    it('cancels the entry once the exchange says that it never got the new order', async () => {
      await moveInDoubt({ arrives: false });
      await letTimePass();

      await confirmNow();

      expect(await readTrades()).toMatchObject([{ status: 'cancelled' }]);
    });

    it('shows the moved entry once when its new order is found, and its end once when that order never arrived', async () => {
      await moveInDoubt({ arrives: true });
      expect(await shownDuring(confirmNow)).toEqual([ORDER_SHOWN, RESTING_ENTRY_SHOWN]);

      await cleanupOfTheSymbol();
      await moveInDoubt({ arrives: false });
      await letTimePass();
      expect(await shownDuring(confirmNow)).toEqual([['emitPositionUpdate', 'cancelled', 'cancelled']]);
    });

    it.each(['closeTradeExecution', 'cancelTradeExecution'] as const)('%s does not drop the entry while its new order is in doubt', async (route) => {
      const { id } = await moveInDoubt({ arrives: true });

      await expect(caller.trading[route]({ id })).rejects.toThrow(MAY_HAVE_BEEN_PLACED);
      expect(await readTrades()).toMatchObject([{ status: 'pending' }]);

      isUnreadable = false;
      await caller.trading[route]({ id });
      expect(await readTrades()).toMatchObject([{ status: 'cancelled' }]);
      expect(await restingOrders()).toEqual([]);
    });
  });

  describe('when a position is reversed', () => {
    beforeEach(() => fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE));
    const reverse = () => caller.futuresTrading.reversePosition({ walletId: wallet.id, symbol: SYMBOL });

    it('says that the new position may be open, and opens it once', async () => {
      loseTheAnswerOf('submitNewOrder', { arrives: true, after: 1 });

      await expect(reverse()).rejects.toThrow(REVERSE_MAY_BE_OPEN);

      expect(fakeFuturesAccount.marketOrdersReceived()).toHaveLength(2);
    });

    it('finds the new position when only its answer was lost', async () => {
      fakeFuturesAccount.planMarketOrders({}, { lostAnswer: LOST_ANSWER });

      const answer = await reverse();

      expect(answer).toMatchObject({ success: true, newSide: 'SHORT', openOrderId: fakeFuturesAccount.lastOrderId() });

      expect(fakeFuturesAccount.marketOrdersReceived()).toHaveLength(2);
    });

    it('does not open the other side when its close cannot be confirmed', async () => {
      loseTheAnswerOf('submitNewOrder', { arrives: true });

      await expect(reverse()).rejects.toThrow(MAY_HAVE_BEEN_PLACED);

      expect(fakeFuturesAccount.marketOrdersReceived()).toHaveLength(1);
    });

    it('runs no ticket order between its two orders', async () => {
      let sendTheTicket: () => void = () => undefined;
      const ticketSent = new Promise<unknown>((resolve) => {
        sendTheTicket = () => resolve(caller.futuresTrading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: '0.002' }));
      });
      fakeFuturesAccount.planMarketOrders({
        beforeTheAnswer: async () => {
          sendTheTicket();
          await new Promise((resolve) => setTimeout(resolve, SUBMIT_OUTCOME_LOOKUP.RETRY_DELAY_MS));
        },
      });

      await reverse();
      await ticketSent;

      expect(fakeFuturesAccount.marketOrdersReceived().map(({ side, quantity }) => [side, quantity])).toEqual([['SELL', QUANTITY], ['SELL', QUANTITY], ['BUY', 0.002]]);
    });
  });
});
