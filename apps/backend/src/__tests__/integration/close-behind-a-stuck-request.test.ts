import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/encryption';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

import { moveLiveEntry } from '../../services/trading/move-live-entry';
import { sendAutomaticEntry } from '../../services/trading/automatic-entry-record';
import { positionSyncService } from '../../services/position-sync';
import { __resetWriteOpMutexForTests, takeTurn, withWriteLock } from '../../services/write-op-mutex';

const SYMBOL = 'BTCUSDT';
const HELD = 0.01;
const ADDED = 0.003;
const HELD_AFTER_THE_ADD = 0.013;
const STOP_PRICE = '48000';
const LONGEST_ANSWER_MS = 8_000;
const HELD_BACK = 'This position was closed while the order was waiting, so the order was not sent.';
const NO_ANSWER = 'The exchange did not answer within 10000 ms';

interface Gate {
  reached: Promise<void>;
  release: () => void;
  wait: () => Promise<void>;
}

const createGate = (): Gate => {
  let markReached: () => void = () => undefined;
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => { markReached = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  return { reached, release, wait: () => { markReached(); return released; } };
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const withoutWaitingForever = <T>(answer: Promise<T>): Promise<T> =>
  Promise.race([answer, sleep(LONGEST_ANSWER_MS).then(() => { throw new Error('The close is still waiting'); })]);

describe('close of a live position behind another request of the symbol', () => {
  let wallet: Wallet;
  let caller: TestCaller;
  let executionId: string;
  let stopId: string;

  const closes: Record<string, () => Promise<unknown>> = {
    'trading.closeTradeExecution': () => caller.trading.closeTradeExecution({ id: executionId }),
    'futuresTrading.closePosition': () => caller.futuresTrading.closePosition({ walletId: wallet.id, symbol: SYMBOL }),
    'futuresTrading.closePositionAndCancelOrders': () => caller.futuresTrading.closePositionAndCancelOrders({ walletId: wallet.id, symbol: SYMBOL }),
  };
  const everyRoute = Object.keys(closes);
  const close = (route = 'futuresTrading.closePosition'): Promise<unknown> => closes[route]!();

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    __resetWriteOpMutexForTests();
    const { user, session } = await createAuthenticatedUser();
    caller = createAuthenticatedCaller(user, session);
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    fakeFuturesAccount.hold(HELD, 49_000);
    const stop = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: String(HELD), reduceOnly: 'true',
    });
    stopId = String(stop.algoId);
    ({ id: executionId } = await createTestTradeExecution({
      userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: '49000', quantity: String(HELD), stopLoss: STOP_PRICE, stopLossAlgoId: stopId,
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const holdForever = (): void => {
    void withWriteLock(wallet.id, SYMBOL, () => new Promise<void>(() => {}));
  };

  const readTrades = () => getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
  const tradeStatus = async (id: string) => (await readTrades()).find((trade) => trade.id === id)?.status;
  const ordersReceived = () => fakeFuturesAccount.marketOrdersReceived().map(({ side, quantity, reduceOnly }) => [side, quantity, reduceOnly]);

  const stickAt = (call: 'setMarginType' | 'cancelOrder'): Gate => {
    const gate = createGate();
    const answer = fakeFuturesAccount.Client.prototype[call] as (...params: unknown[]) => Promise<unknown>;
    vi.spyOn(fakeFuturesAccount.Client.prototype, call).mockImplementationOnce(async function (this: unknown, ...params: unknown[]) {
      await gate.wait();
      return answer.apply(this, params) as never;
    });
    return gate;
  };

  const buyMore = (stopLoss?: string) =>
    caller.futuresTrading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: String(ADDED), stopLoss });

  it.each(everyRoute)('%s closes when the other request never ends', async (route) => {
    holdForever();

    await withoutWaitingForever(close(route));

    expect(ordersReceived()).toEqual([['SELL', HELD, true]]);
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
  });

  it.each(everyRoute)('%s pressed twice at once sells once', async (route) => {
    holdForever();
    const sellsSlowly = { beforeTheAnswer: () => sleep(1_000) };
    fakeFuturesAccount.planMarketOrders(sellsSlowly, sellsSlowly);

    const answers = await Promise.allSettled([close(route), close(route)]);

    expect(ordersReceived()).toEqual([['SELL', HELD, true]]);
    expect(answers.filter(({ status }) => status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
  });

  it('a second close that stops waiting for the first one sells only what is still held', async () => {
    const firstAnswer = createGate();
    fakeFuturesAccount.planMarketOrders({ beforeTheAnswer: firstAnswer.wait });
    const first = close();
    await firstAnswer.reached;

    await expect(withoutWaitingForever(close())).resolves.toMatchObject({ success: true });

    expect(ordersReceived()).toEqual([['SELL', HELD, true]]);
    firstAnswer.release();
    await first;
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
  });

  it('a close refused for having nothing to reduce counts as closed only when the position is gone', async () => {
    const refusal = Object.assign(new Error('ReduceOnly Order is rejected.'), { code: -2022 });
    fakeFuturesAccount.planMarketOrders({ refusal });

    await expect(close()).rejects.toThrow('ReduceOnly');

    expect(await tradeStatus(executionId)).toBe('open');
    expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId]);

    fakeFuturesAccount.planMarketOrders({ refusal, beforeTheRefusal: () => fakeFuturesAccount.closeOnTheExchange() });
    await expect(close()).resolves.toMatchObject({ success: true });
    expect(await tradeStatus(executionId)).toBe('closed');
  });

  it('holds back an add asked before the close, and sends one asked after it', async () => {
    const stuck = stickAt('setMarginType');
    const before = buyMore().then(() => 'sent', (error: Error) => error.message);
    await stuck.reached;

    const closing = close();
    const after = buyMore();
    await withoutWaitingForever(closing);
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
    stuck.release();

    expect(await before).toBe(HELD_BACK);
    await expect(after).resolves.toMatchObject({ status: 'FILLED' });
    expect(ordersReceived()).toEqual([['SELL', HELD, true], ['BUY', ADDED, false]]);
  });

  it('holds back an add asked before the close through the route that takes no lock', async () => {
    const stuck = stickAt('setMarginType');
    const before = caller.trading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: String(ADDED), marketType: 'FUTURES' })
      .then(() => 'sent', (error: Error) => error.message);
    await stuck.reached;
    await close();
    stuck.release();

    expect(await before).toBe(HELD_BACK);
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
  });

  it('closes an add that was already on the exchange, and position sync takes away the trade and the stop it leaves', async () => {
    const addAnswer = createGate();
    fakeFuturesAccount.planMarketOrders({ beforeTheAnswer: addAnswer.wait });
    const adding = buyMore(STOP_PRICE);
    await addAnswer.reached;

    await withoutWaitingForever(close('futuresTrading.closePositionAndCancelOrders'));
    expect(ordersReceived()).toEqual([['BUY', ADDED, false], ['SELL', HELD_AFTER_THE_ADD, true]]);
    addAnswer.release();
    await adding;
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
    expect(fakeFuturesAccount.workingAlgoIds()).toHaveLength(1);

    await positionSyncService.syncWallet(wallet);
    await positionSyncService.syncWallet(wallet);

    expect((await readTrades()).filter(({ status }) => status === 'open')).toEqual([]);
    await vi.waitFor(() => expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]));
  });

  it('does not let a reverse open the other side once the position was closed between its two orders', async () => {
    const firstLeg = createGate();
    fakeFuturesAccount.planMarketOrders({ beforeTheAnswer: firstLeg.wait });
    const reversing = caller.futuresTrading.reversePosition({ walletId: wallet.id, symbol: SYMBOL }).then(() => 'reversed', (error: Error) => error.message);
    await firstLeg.reached;

    await withoutWaitingForever(close());
    firstLeg.release();

    expect(await reversing).toContain(HELD_BACK);
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
  });

  it('does not place the new order of an entry being moved', async () => {
    const account = new fakeFuturesAccount.Client();
    const { orderId } = await account.submitNewOrder({ symbol: SYMBOL, side: 'BUY', type: 'LIMIT', quantity: ADDED, price: 48_500 });
    const entryId = generateEntityId();
    const owner = { userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL };
    await getTestDatabase().insert(orders).values({
      ...owner, orderId: String(orderId), side: 'BUY', type: 'LIMIT', price: '48500', origQty: String(ADDED), executedQty: '0', status: 'NEW', marketType: 'FUTURES', time: 1, updateTime: 1,
    });
    await getTestDatabase().insert(tradeExecutions).values({
      ...owner, id: entryId, side: 'LONG', entryPrice: '48500', quantity: String(ADDED), entryOrderId: String(orderId), entryOrderType: 'LIMIT', status: 'pending', openedAt: new Date(), marketType: 'FUTURES',
    });
    const stuck = stickAt('cancelOrder');
    const moving = moveLiveEntry({ wallet, executionId: entryId, symbol: SYMBOL, newPrice: '48600' }).then(() => 'moved', (error: Error) => error.message);
    await stuck.reached;

    await withoutWaitingForever(close());
    stuck.release();

    expect(await moving).toBe(HELD_BACK);
    expect(await account.getAllOpenOrders()).toEqual([]);
    expect(await tradeStatus(entryId)).toBe('cancelled');
  });

  it('does not send an automatic entry decided before the close', async () => {
    const turn = takeTurn();
    await close();
    const send = vi.fn();

    await expect(sendAutomaticEntry({ wallet, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', turn, send })).rejects.toThrow(HELD_BACK);

    expect(send).not.toHaveBeenCalled();
  });

  it.each(everyRoute)('%s finds its order by the client id when the answer never comes', async (route) => {
    fakeFuturesAccount.planMarketOrders({ staysSilent: 'AFTER_THE_FILL' });

    await close(route);

    expect(ordersReceived()).toEqual([['SELL', HELD, true]]);
    expect(fakeFuturesAccount.positionQuantity()).toBe(0);
  });

  it.each(everyRoute)('%s fails, sends nothing again and keeps the stop when the exchange never got the order', async (route) => {
    fakeFuturesAccount.planMarketOrders({ staysSilent: 'WITHOUT_RECEIVING_IT' });

    await expect(close(route)).rejects.toThrow(NO_ANSWER);

    expect(ordersReceived()).toEqual([['SELL', HELD, true]]);
    expect(await tradeStatus(executionId)).toBe('open');
    expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId]);
  });

  it.each([
    ['futuresTrading.createOrder', () => buyMore()],
    ['trading.createOrder', () => caller.trading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: String(ADDED), marketType: 'FUTURES' })],
  ])('%s sends a market entry once and finds it when the answer never comes', async (_route, enter) => {
    fakeFuturesAccount.planMarketOrders({ staysSilent: 'AFTER_THE_FILL' });

    const answer = await enter();

    expect(answer).toMatchObject({ status: 'FILLED', orderId: fakeFuturesAccount.lastOrderId() });
    expect(ordersReceived()).toEqual([['BUY', ADDED, false]]);
  });

  it('cancels a LIMIT entry whose cancel is never answered', async () => {
    const account = new fakeFuturesAccount.Client();
    const { orderId } = await account.submitNewOrder({ symbol: SYMBOL, side: 'BUY', type: 'LIMIT', quantity: ADDED, price: 48_500 });
    const cancel = account.cancelOrder.bind(account);
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockImplementationOnce(async (order) => {
      await cancel(order);
      return new Promise<never>(() => {});
    });

    await expect(caller.futuresTrading.cancelOrder({ walletId: wallet.id, symbol: SYMBOL, orderId: String(orderId) })).resolves.toMatchObject({ status: 'CANCELED' });

    expect(await account.getAllOpenOrders()).toEqual([]);
  });

  it('keeps a spot close waiting, because spot has no order that can only reduce', async () => {
    const spot = await createTestWallet({
      userId: wallet.userId, walletType: 'testnet', marketType: 'SPOT', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    const { id } = await createTestTradeExecution({ userId: wallet.userId, walletId: spot.id, symbol: SYMBOL, side: 'LONG', entryPrice: '49000', quantity: String(HELD) });
    await getTestDatabase().update(tradeExecutions).set({ marketType: 'SPOT' }).where(eq(tradeExecutions.id, id));
    const holder = createGate();
    void withWriteLock(spot.id, SYMBOL, holder.wait);
    const closing = caller.trading.closeTradeExecution({ id });

    await sleep(6_000);
    expect(ordersReceived()).toEqual([]);

    holder.release();
    await closing;
    expect(ordersReceived()).toHaveLength(1);
  });
});
