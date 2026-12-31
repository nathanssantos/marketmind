import { TRPCError } from '@trpc/server';
import { USDMClient, type WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import type { FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { refusalOf } from '../../utils/trpc-errors';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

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
    get: (_target, property) => (typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined),
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService, type BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { logger } from '../../logging/logger';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

type EntryType = 'LIMIT' | 'STOP_MARKET';

const SYMBOL = 'BTCUSDT';
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 52_000;
const ORDER_QUANTITY = 0.01;
const FIRST_PART = 0.003;
const REST = 0.007;
const HELD_QUANTITY = 0.02;
const OTHER_HELD_QUANTITY = 0.01;
const FIRST_PRICE: Record<EntryType, number> = { LIMIT: 49_800, STOP_MARKET: 50_500 };
const NEW_PRICE: Record<EntryType, number> = { LIMIT: 49_700, STOP_MARKET: 50_600 };
const OTHER_NEW_PRICE: Record<EntryType, number> = { LIMIT: 49_600, STOP_MARKET: 50_700 };
const ENTRY_TYPES: EntryType[] = ['LIMIT', 'STOP_MARKET'];
const TIME_FOR_A_REPORT_THAT_DOES_NOT_WAIT_MS = 300;
const TRIGGERED_MESSAGE = 'This entry already triggered and can no longer be cancelled.';
const REFUSAL = { code: -2019, message: 'Margin is insufficient.' };
const LOST_ANSWER = { code: -1007, message: 'Timeout waiting for response from backend server. Send status unknown; execution status unknown.' };

const { Client } = fakeFuturesAccount;
const CANCEL_CALL = { LIMIT: 'cancelOrder', STOP_MARKET: 'cancelAlgoOrder' } as const;
const SUBMIT_CALL = { LIMIT: 'submitNewOrder', STOP_MARKET: 'submitNewAlgoOrder' } as const;

describe('moving a pending entry of a live futures wallet', () => {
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
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    stream = binanceFuturesUserStreamService;
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => undefined);
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: new USDMClient() });
  });

  afterEach(() => {
    stream.stop();
    vi.restoreAllMocks();
  });

  const executionsWith = (status: string): Promise<TradeExecution[]> =>
    getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, status)));

  const placeEntry = async (type: EntryType, protectionMode: 'OCO' | 'INDEPENDENT' = 'OCO'): Promise<TradeExecution & { entryOrderId: string }> => {
    const price = String(FIRST_PRICE[type]);
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type, quantity: String(ORDER_QUANTITY),
      ...(type === 'LIMIT' ? { price } : { stopPrice: price }),
      referencePrice: fakeFuturesAccount.MARK_PRICE, stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT), protectionMode,
    });
    const [entry] = await executionsWith('pending');
    if (!entry?.entryOrderId) throw new Error('The entry has no order');
    return { ...entry, entryOrderId: entry.entryOrderId };
  };

  const move = (entry: TradeExecution, newPrice: number) => caller.trading.updatePendingEntry({ id: entry.id, newPrice });

  const errorOf = async (answer: Promise<unknown>): Promise<TRPCError> => {
    const error = await answer.then(() => null, (reason: unknown) => reason);
    if (!(error instanceof TRPCError)) throw new Error('The route answered success');
    return error;
  };

  const entryOrdersWorking = async (): Promise<Array<{ id: string; price: number; quantity: number }>> => {
    const account = new Client();
    const limits = (await account.getAllOpenOrders()).map((order) => ({
      id: String(order.orderId), price: parseFloat(order.price), quantity: fakeFuturesAccount.restingQuantity(String(order.orderId)),
    }));
    const conditionals = (await account.getOpenAlgoOrders()).filter((order) => !order.reduceOnly).map((order) => ({
      id: String(order.algoId), price: parseFloat(order.triggerPrice ?? '0'), quantity: parseFloat(order.quantity),
    }));
    return [...limits, ...conditionals];
  };

  const expectOneOrderAndItsRow = async (price: number, quantity: number): Promise<string> => {
    const working = await entryOrdersWorking();
    expect(working).toEqual([{ id: expect.any(String), price, quantity }]);
    const pending = await executionsWith('pending');
    expect(pending.map((row) => [row.entryOrderId, parseFloat(row.entryPrice), parseFloat(row.limitEntryPrice ?? '0'), parseFloat(row.quantity)]))
      .toEqual([[working[0]!.id, price, price, quantity]]);
    return working[0]!.id;
  };

  const expectOneProtectedTrade = async (quantity: number): Promise<void> => {
    expect((await executionsWith('open')).map((row) => parseFloat(row.quantity))).toEqual([quantity]);
    expect(fakeFuturesAccount.positionQuantity()).toBe(quantity);
    expect(fakeFuturesAccount.workingProtection()).toEqual([
      ['STOP_MARKET', STOP_LOSS, quantity],
      ['TAKE_PROFIT_MARKET', TAKE_PROFIT, quantity],
    ]);
  };

  const report = (event: FuturesOrderUpdate): Promise<void> => handleOrderUpdate(stream, wallet.id, event);

  const reportsOfATriggeredEntry = (price: number): { triggered: FuturesAlgoOrderUpdate; filled: FuturesOrderUpdate } => {
    const algoId = fakeFuturesAccount.triggerConditionalEntry(price);
    const filled = fakeFuturesAccount.reportOf(fakeFuturesAccount.lastOrderId());
    const triggered: FuturesAlgoOrderUpdate = {
      e: 'ALGO_UPDATE', E: 1, T: 1,
      o: {
        aid: Number(algoId), caid: filled.o.c, at: 'CONDITIONAL', s: SYMBOL, S: 'BUY', o: 'STOP_MARKET', ps: 'BOTH', f: 'GTC', q: filled.o.q, X: 'TRIGGERED',
        ai: '', ap: '0', aq: '0', tp: String(price), p: '0', wt: 'MARK_PRICE', R: false, cp: false, pP: true,
      },
    };
    return { triggered, filled: { ...filled, o: { ...filled.o, c: 'id-given-by-the-exchange', st: 'ALGO_CONDITION', si: Number(algoId) } } };
  };

  const reportTriggeredEntry = async ({ triggered, filled }: ReturnType<typeof reportsOfATriggeredEntry>): Promise<void> => {
    const opening = handleAlgoOrderUpdate(stream, wallet.id, triggered);
    await Promise.all([opening, report(filled)]);
  };

  const giveTimeTo = (handling: Promise<unknown>): Promise<unknown> =>
    Promise.race([handling, new Promise((resolve) => setTimeout(resolve, TIME_FOR_A_REPORT_THAT_DOES_NOT_WAIT_MS))]);

  const afterTheNewOrderIsAccepted = (type: EntryType, act: (orderId: string) => Promise<unknown>): void => {
    const submit = Client.prototype[SUBMIT_CALL[type]] as (this: unknown, request: unknown) => Promise<{ orderId?: number; algoId?: number }>;
    vi.spyOn(Client.prototype, SUBMIT_CALL[type]).mockImplementationOnce(async function (this: unknown, request: unknown) {
      const accepted = await submit.call(this, request);
      await act(String(accepted.orderId ?? accepted.algoId));
      return accepted as never;
    });
  };

  describe.each(ENTRY_TYPES)('placed as %s', (type) => {
    it('replaces the order and keeps the row', async () => {
      const entry = await placeEntry(type);

      const answer = await move(entry, NEW_PRICE[type]);

      const newOrderId = await expectOneOrderAndItsRow(NEW_PRICE[type], ORDER_QUANTITY);
      expect(answer).toMatchObject({ oldOrderId: entry.entryOrderId, newOrderId });
      expect(newOrderId).not.toBe(entry.entryOrderId);
    });

    it('sends no new order when the exchange refuses the cancel', async () => {
      const entry = await placeEntry(type);
      vi.spyOn(Client.prototype, CANCEL_CALL[type]).mockRejectedValue({ code: -1008, message: 'Server is currently overloaded.' });

      const error = await errorOf(move(entry, NEW_PRICE[type]));

      expect(error.message).toContain('Server is currently overloaded.');
      expect(await expectOneOrderAndItsRow(FIRST_PRICE[type], ORDER_QUANTITY)).toBe(entry.entryOrderId);
    });

    it('sends no new order when the answer to the cancel is lost', async () => {
      const entry = await placeEntry(type);
      const cancel = Client.prototype[CANCEL_CALL[type]] as (this: unknown, request: unknown) => Promise<unknown>;
      vi.spyOn(Client.prototype, CANCEL_CALL[type]).mockImplementationOnce(async function (this: unknown, request: unknown) {
        await cancel.call(this, request);
        throw LOST_ANSWER;
      });

      const error = await errorOf(move(entry, NEW_PRICE[type]));

      expect(error.message).toContain(LOST_ANSWER.message);
      expect(await entryOrdersWorking()).toEqual([]);
      expect((await executionsWith('pending')).map((row) => row.entryOrderId)).toEqual([entry.entryOrderId]);
    });

    it('cancels the entry and answers with the refusal when the new order is refused', async () => {
      const entry = await placeEntry(type);
      vi.spyOn(Client.prototype, SUBMIT_CALL[type]).mockRejectedValueOnce(REFUSAL);

      const error = await errorOf(move(entry, NEW_PRICE[type]));

      expect(error.message).toContain(REFUSAL.message);
      expect(await entryOrdersWorking()).toEqual([]);
      expect((await executionsWith('cancelled')).map((row) => row.id)).toEqual([entry.id]);
    });

    it('keeps the new order when only its answer is lost', async () => {
      const entry = await placeEntry(type);
      afterTheNewOrderIsAccepted(type, () => Promise.reject(LOST_ANSWER));

      await move(entry, NEW_PRICE[type]);

      await expectOneOrderAndItsRow(NEW_PRICE[type], ORDER_QUANTITY);
    });

    it('says that the outcome is unknown when the new order is never found', async () => {
      const entry = await placeEntry(type);
      vi.spyOn(Client.prototype, SUBMIT_CALL[type]).mockRejectedValueOnce(LOST_ANSWER);

      const error = await errorOf(move(entry, NEW_PRICE[type]));

      expect(error.message).toContain('execution status unknown');
      expect(await executionsWith('pending')).toEqual([]);
    });

    it('leaves one order when two moves run at once', async () => {
      const entry = await placeEntry(type);

      const moves = await Promise.all([move(entry, NEW_PRICE[type]), move(entry, OTHER_NEW_PRICE[type])]);

      const lastMove = moves.findIndex(({ newOrderId }) => !moves.some(({ oldOrderId }) => oldOrderId === newOrderId));
      const lastPrice = [NEW_PRICE[type], OTHER_NEW_PRICE[type]][lastMove];
      expect(await expectOneOrderAndItsRow(lastPrice ?? 0, ORDER_QUANTITY)).toBe(moves[lastMove]?.newOrderId);
    });

    it('refuses to move an entry whose order is not known', async () => {
      const entry = await placeEntry(type);
      await getTestDatabase().update(tradeExecutions).set({ entryOrderId: null }).where(eq(tradeExecutions.id, entry.id));

      const error = await errorOf(move(entry, NEW_PRICE[type]));

      expect(error.message).toBe('Entry order not found');
      expect((await entryOrdersWorking()).map((order) => order.id)).toEqual([entry.entryOrderId]);
    });

    const takeTheRow = (entry: TradeExecution) => () =>
      getTestDatabase().update(tradeExecutions).set({ status: 'cancelled' }).where(eq(tradeExecutions.id, entry.id));

    it('cancels the new order when the entry was cancelled meanwhile', async () => {
      const entry = await placeEntry(type);
      afterTheNewOrderIsAccepted(type, takeTheRow(entry));

      const error = await errorOf(move(entry, NEW_PRICE[type]));

      expect(error.code).toBe('NOT_FOUND');
      expect(await entryOrdersWorking()).toEqual([]);
    });

    it('answers with the error of the exchange and logs the order when that new order is not cancelled', async () => {
      const entry = await placeEntry(type);
      const logged = vi.spyOn(logger, 'error');
      let newOrderId = '';
      afterTheNewOrderIsAccepted(type, async (orderId) => {
        newOrderId = orderId;
        await takeTheRow(entry)();
        vi.spyOn(Client.prototype, CANCEL_CALL[type]).mockRejectedValue(REFUSAL);
      });

      const error = await errorOf(move(entry, NEW_PRICE[type]));

      expect(error.message).toContain(REFUSAL.message);
      expect(logged).toHaveBeenCalledWith(expect.objectContaining({ orderId: newOrderId }), expect.any(String));
    });
  });

  describe('that triggered', () => {
    it('sends no new order and opens the entry with its stop and target', async () => {
      const entry = await placeEntry('STOP_MARKET');
      const reports = reportsOfATriggeredEntry(FIRST_PRICE.STOP_MARKET);

      const error = await errorOf(move(entry, NEW_PRICE.STOP_MARKET));

      expect(error.message).toBe(TRIGGERED_MESSAGE);
      expect(refusalOf(error)).toBe('ENTRY_ALREADY_TRIGGERED');
      expect(await entryOrdersWorking()).toEqual([]);
      await reportTriggeredEntry(reports);
      await expectOneProtectedTrade(ORDER_QUANTITY);
    });

    it('opens one trade when the new order triggers and fills before its id is stored', async () => {
      const entry = await placeEntry('STOP_MARKET');
      let handling: Promise<unknown> = Promise.resolve();
      afterTheNewOrderIsAccepted('STOP_MARKET', () => {
        handling = reportTriggeredEntry(reportsOfATriggeredEntry(NEW_PRICE.STOP_MARKET));
        return giveTimeTo(handling);
      });

      await move(entry, NEW_PRICE.STOP_MARKET);
      await handling;

      await expectOneProtectedTrade(ORDER_QUANTITY);
      expect((await executionsWith('open')).map((row) => row.id)).toEqual([entry.id]);
      expect(await executionsWith('pending')).toEqual([]);
    });
  });

  describe('that adds to an open position', () => {
    const holdPosition = async (quantity = HELD_QUANTITY): Promise<string> => {
      fakeFuturesAccount.hold(fakeFuturesAccount.positionQuantity() + quantity, fakeFuturesAccount.MARK_PRICE);
      const id = generateEntityId();
      await getTestDatabase().insert(tradeExecutions).values({
        id, userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: String(fakeFuturesAccount.MARK_PRICE),
        quantity: String(quantity), openedAt: new Date(), status: 'open', entryOrderType: 'MARKET', marketType: 'FUTURES', leverage: 10,
      });
      return id;
    };

    it.each(ENTRY_TYPES)('counts the %s add once when the new order fills before its id is stored', async (type) => {
      const heldId = await holdPosition();
      const entry = await placeEntry(type);
      let handling: Promise<unknown> = Promise.resolve();
      afterTheNewOrderIsAccepted(type, (orderId) => {
        handling = type === 'LIMIT'
          ? report(fakeFuturesAccount.fill(orderId, ORDER_QUANTITY, NEW_PRICE.LIMIT))
          : reportTriggeredEntry(reportsOfATriggeredEntry(NEW_PRICE.STOP_MARKET));
        return giveTimeTo(handling);
      });

      await move(entry, NEW_PRICE[type]);
      await handling;

      const [open, ...others] = await executionsWith('open');
      expect(others).toEqual([]);
      expect(open?.id).toBe(heldId);
      expect(parseFloat(open?.quantity ?? '0')).toBe(fakeFuturesAccount.positionQuantity());
      expect(await executionsWith('pending')).toEqual([]);
    });

    it('does not count again a part that the account update already brought', async () => {
      const heldId = await holdPosition();
      const entry = await placeEntry('LIMIT');
      fakeFuturesAccount.fillWithoutAReport(entry.entryOrderId, FIRST_PART, FIRST_PRICE.LIMIT);
      await getTestDatabase().update(tradeExecutions).set({ quantity: String(HELD_QUANTITY + FIRST_PART) }).where(eq(tradeExecutions.id, heldId));
      vi.spyOn(Client.prototype, 'getPositionsV3').mockRejectedValue(new Error('Read timed out'));

      await move(entry, NEW_PRICE.LIMIT);

      expect((await executionsWith('open')).map((row) => [row.id, parseFloat(row.quantity)])).toEqual([[heldId, HELD_QUANTITY + FIRST_PART]]);
      await expectOneOrderAndItsRow(NEW_PRICE.LIMIT, REST);
    });

    it('adds a triggered entry once, with its own stop and target, beside several open trades', async () => {
      await holdPosition();
      await holdPosition(OTHER_HELD_QUANTITY);
      const entry = await placeEntry('STOP_MARKET', 'INDEPENDENT');
      let handling: Promise<unknown> = Promise.resolve();
      afterTheNewOrderIsAccepted('STOP_MARKET', () => {
        const { triggered, filled } = reportsOfATriggeredEntry(NEW_PRICE.STOP_MARKET);
        handling = handleAlgoOrderUpdate(stream, wallet.id, triggered);
        return report(filled);
      });

      await move(entry, NEW_PRICE.STOP_MARKET);
      await handling;

      const open = await executionsWith('open');
      expect(open).toHaveLength(2);
      expect(open.reduce((total, row) => total + parseFloat(row.quantity), 0)).toBeCloseTo(fakeFuturesAccount.positionQuantity(), 8);
      expect(await executionsWith('pending')).toEqual([]);
      expect(fakeFuturesAccount.workingProtection()).toEqual([
        ['STOP_MARKET', STOP_LOSS, ORDER_QUANTITY],
        ['TAKE_PROFIT_MARKET', TAKE_PROFIT, ORDER_QUANTITY],
      ]);
    });
  });

  describe('with independent stop and target', () => {
    it.each(ENTRY_TYPES)('protects the %s entry with them when the moved order fills', async (type) => {
      const entry = await placeEntry(type, 'INDEPENDENT');

      const { newOrderId } = await move(entry, NEW_PRICE[type]);
      if (type === 'LIMIT') await report(fakeFuturesAccount.fill(String(newOrderId), ORDER_QUANTITY, NEW_PRICE.LIMIT));
      else await reportTriggeredEntry(reportsOfATriggeredEntry(NEW_PRICE.STOP_MARKET));

      await expectOneProtectedTrade(ORDER_QUANTITY);
    });
  });

  describe('that filled', () => {
    it('sends no new order and opens the entry with its stop and target', async () => {
      const entry = await placeEntry('LIMIT');
      const filled = fakeFuturesAccount.fill(entry.entryOrderId, ORDER_QUANTITY, FIRST_PRICE.LIMIT);

      await errorOf(move(entry, NEW_PRICE.LIMIT));

      expect(await entryOrdersWorking()).toEqual([]);
      await report(filled);
      await expectOneProtectedTrade(ORDER_QUANTITY);
    });

    it('opens the part that filled and sends only the rest', async () => {
      const entry = await placeEntry('LIMIT');
      fakeFuturesAccount.fillWithoutAReport(entry.entryOrderId, FIRST_PART, FIRST_PRICE.LIMIT);

      const answer = await move(entry, NEW_PRICE.LIMIT);

      expect(parseFloat(answer.newQty)).toBe(REST);
      await expectOneOrderAndItsRow(NEW_PRICE.LIMIT, REST);
      await expectOneProtectedTrade(FIRST_PART);
    });

    it('counts once a part whose report arrives during the move', async () => {
      const entry = await placeEntry('LIMIT');
      const cancel = Client.prototype.cancelOrder;
      let handling: Promise<unknown> = Promise.resolve();
      vi.spyOn(Client.prototype, 'cancelOrder').mockImplementationOnce(async function (this: InstanceType<typeof Client>, request) {
        handling = report(fakeFuturesAccount.fill(entry.entryOrderId, FIRST_PART, FIRST_PRICE.LIMIT));
        await giveTimeTo(handling);
        return cancel.call(this, request);
      });

      await move(entry, NEW_PRICE.LIMIT);
      await Promise.all([handling, report(fakeFuturesAccount.reportOf(entry.entryOrderId))]);

      await expectOneOrderAndItsRow(NEW_PRICE.LIMIT, REST);
      await expectOneProtectedTrade(FIRST_PART);
    });

    it('keeps the fee of a part that is still being read when the move starts', async () => {
      const entry = await placeEntry('LIMIT');
      const readTrades = Client.prototype.getAccountTrades;
      let release: () => void = () => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reading = new Promise<void>((resolve) => {
        vi.spyOn(Client.prototype, 'getAccountTrades').mockImplementationOnce(async function (this: InstanceType<typeof Client>, request) {
          resolve();
          await released;
          return readTrades.call(this, request);
        });
      });
      const part = report(fakeFuturesAccount.fill(entry.entryOrderId, FIRST_PART, FIRST_PRICE.LIMIT));
      await reading;

      const moving = move(entry, NEW_PRICE.LIMIT);
      await giveTimeTo(moving);
      release();
      await Promise.all([part, moving]);

      const [open] = await executionsWith('open');
      expect(parseFloat(open?.entryFee ?? '0')).toBeCloseTo(FIRST_PART * fakeFuturesAccount.COMMISSION_PER_UNIT, 8);
      await expectOneOrderAndItsRow(NEW_PRICE.LIMIT, REST);
    });

    it('opens one trade when the new order fills before its id is stored', async () => {
      const entry = await placeEntry('LIMIT');
      let handling: Promise<unknown> = Promise.resolve();
      afterTheNewOrderIsAccepted('LIMIT', (orderId) => {
        handling = report(fakeFuturesAccount.fill(orderId, ORDER_QUANTITY, NEW_PRICE.LIMIT));
        return giveTimeTo(handling);
      });

      await move(entry, NEW_PRICE.LIMIT);
      await handling;

      await expectOneProtectedTrade(ORDER_QUANTITY);
      expect((await executionsWith('open')).map((row) => row.id)).toEqual([entry.id]);
      expect(await executionsWith('pending')).toEqual([]);
    });

    it('keeps the part that filled when the order of the rest is refused', async () => {
      const entry = await placeEntry('LIMIT');
      fakeFuturesAccount.fillWithoutAReport(entry.entryOrderId, FIRST_PART, FIRST_PRICE.LIMIT);
      vi.spyOn(Client.prototype, 'submitNewOrder').mockRejectedValueOnce(REFUSAL);

      await errorOf(move(entry, NEW_PRICE.LIMIT));

      await expectOneProtectedTrade(FIRST_PART);
      expect(await executionsWith('pending')).toEqual([]);
    });

    it.each<[string, () => void]>([
      ['cannot be read', () => vi.spyOn(Client.prototype, 'getOrder').mockRejectedValue(LOST_ANSWER)],
      ['is still reported as working', () => {
        const getOrder = Client.prototype.getOrder;
        vi.spyOn(Client.prototype, 'getOrder').mockImplementation(async function (this: InstanceType<typeof Client>, request) {
          return { ...(await getOrder.call(this, request)), status: 'PARTIALLY_FILLED' };
        });
      }],
    ])('sends no new order and leaves the row to the order sync when the cancelled order %s', async (_reading, breakTheReading) => {
      const entry = await placeEntry('LIMIT');
      fakeFuturesAccount.fillWithoutAReport(entry.entryOrderId, FIRST_PART, FIRST_PRICE.LIMIT);
      breakTheReading();

      await errorOf(move(entry, NEW_PRICE.LIMIT));

      expect(await entryOrdersWorking()).toEqual([]);
      expect((await executionsWith('pending')).map((row) => [row.entryOrderId, parseFloat(row.quantity)])).toEqual([[entry.entryOrderId, ORDER_QUANTITY]]);
    });
  });

  it('cancels the stored stop of an entry whose new order is refused', async () => {
    const entry = await placeEntry('LIMIT');
    const stop = await new Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', quantity: String(ORDER_QUANTITY), triggerPrice: String(STOP_LOSS), reduceOnly: 'true',
    });
    await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: String(stop.algoId), stopLossIsAlgo: true }).where(eq(tradeExecutions.id, entry.id));
    vi.spyOn(Client.prototype, 'submitNewOrder').mockRejectedValueOnce(REFUSAL);

    await errorOf(move(entry, NEW_PRICE.LIMIT));

    expect(fakeFuturesAccount.workingProtection()).toEqual([]);
  });
});
