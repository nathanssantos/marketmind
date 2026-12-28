import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions } from '../../db/schema';
import { encryptApiKey } from '../../services/encryption';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';

const { mockEmitOrderCancelled } = vi.hoisted(() => ({ mockEmitOrderCancelled: vi.fn() }));

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', async (importOriginal) => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitOrderCancelled') return mockEmitOrderCancelled;
      return typeof property === 'string' && property.startsWith('emit') ? () => undefined : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import { binanceUserStreamService } from '../../services/binance-user-stream';
import type { SpotExecutionReport } from '../../services/user-stream';

const SYMBOL = 'BTCUSDT';
const QUANTITY = 0.01;
const PART = 0.004;
const PRICE = 49_800;
const TRIGGER_PRICE = 49_000;
const SECOND_PART = 0.001;
const SECOND_PRICE = 49_700;
const AVERAGE_PRICE = 49_780;
const EXCHANGE_FAILURE = { code: -1000, message: 'An unknown error occurred while processing the request.' };
const NOT_CONFIRMED = { status: 'NOT_CONFIRMED', reason: 'Not every cancel was confirmed. Orders that may still be open on Binance: 1.' };

interface SpotStream {
  handleOrderUpdate: (walletId: string, event: SpotExecutionReport) => Promise<void>;
}

type Market = 'FUTURES' | 'SPOT';
type Trade = 'pending' | 'open' | 'none';

describe('what trading.cancelOrder answers', () => {
  let caller: TestCaller;
  let owner: { userId: string; walletId: string };
  let marketType: Market;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    mockEmitOrderCancelled.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const useWallet = async (walletType: 'live' | 'paper', market: Market): Promise<void> => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({
      userId: user.id, walletType, marketType: market, apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    owner = { userId: user.id, walletId: wallet.id };
    marketType = market;
  };

  const record = async ({ orderId, type, trade }: { orderId: string; type: 'LIMIT' | 'STOP_MARKET'; trade: Trade }): Promise<string> => {
    await createTestOrder({ ...owner, orderId, type, marketType, symbol: SYMBOL, side: 'BUY', price: String(PRICE), origQty: String(QUANTITY), executedQty: '0', status: 'NEW' });
    if (trade === 'none') return orderId;
    await getTestDatabase().insert(tradeExecutions).values({
      ...owner, id: generateEntityId(), marketType, symbol: SYMBOL, side: 'LONG', entryPrice: String(PRICE), quantity: String(QUANTITY),
      entryOrderId: orderId, entryOrderType: type, status: trade, openedAt: new Date(), leverage: 1,
    });
    return orderId;
  };

  const restLimit = async (trade: Trade = 'pending'): Promise<string> => {
    const { orderId } = await new fakeFuturesAccount.Client().submitNewOrder({ symbol: SYMBOL, side: 'BUY', type: 'LIMIT', quantity: QUANTITY, price: PRICE });
    return record({ orderId: String(orderId), type: 'LIMIT', trade });
  };

  const restReduceOnlyStop = async (): Promise<string> => {
    const { algoId } = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', quantity: String(QUANTITY), triggerPrice: String(TRIGGER_PRICE), reduceOnly: 'true',
    });
    return record({ orderId: String(algoId), type: 'STOP_MARKET', trade: 'none' });
  };

  const cancel = async (orderId: string) => {
    const { status, reason } = await caller.trading.cancelOrder({ walletId: owner.walletId, symbol: SYMBOL, orderId, marketType });
    return reason === undefined ? { status } : { status, reason };
  };

  const rowsOf = async (orderId: string) => {
    const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
    const trades = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, owner.walletId));
    return { order: order?.status, trades: trades.map(({ status, quantity }) => [status, parseFloat(quantity)]) };
  };

  const fill = (orderId: string, quantity: number): void => fakeFuturesAccount.fillWithoutAReport(orderId, quantity, PRICE);

  describe('on a live futures wallet', () => {
    beforeEach(() => useWallet('live', 'FUTURES'));

    it('cancelled, when the order still waited', async () => {
      const orderId = await restLimit();

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      expect(fakeFuturesAccount.restingQuantity(orderId)).toBe(0);
      expect(await rowsOf(orderId)).toEqual({ order: 'CANCELED', trades: [['cancelled', QUANTITY]] });
    });

    it('executed, when the entry filled before the cancel, and opens the trade', async () => {
      const orderId = await restLimit();
      fill(orderId, QUANTITY);

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'FILLED', trades: [['open', QUANTITY]] });
    });

    it('executed, when the trade of the filled entry is already open, and leaves the order to its fill report', async () => {
      const orderId = await restLimit('open');
      fill(orderId, QUANTITY);

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'NEW', trades: [['open', QUANTITY]] });
      expect(mockEmitOrderCancelled).not.toHaveBeenCalled();
    });

    it.each<Trade>(['pending', 'none'])('cancelled, when the order was cancelled elsewhere before (trade: %s)', async (trade) => {
      const orderId = await restLimit(trade);
      fakeFuturesAccount.end(orderId, 'CANCELED');

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'CANCELED', trades: trade === 'none' ? [] : [['cancelled', QUANTITY]] });
    });

    it('cancelled, when a part had filled and this cancel ended the rest', async () => {
      const orderId = await restLimit();
      fill(orderId, PART);

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      expect((await rowsOf(orderId)).trades).toContainEqual(['open', PART]);
      expect(fakeFuturesAccount.positionQuantity()).toBe(PART);
    });

    it('executed, when a part had filled and nothing was left to cancel', async () => {
      const orderId = await restLimit();
      fill(orderId, PART);
      fakeFuturesAccount.end(orderId, 'EXPIRED');

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      expect((await rowsOf(orderId)).trades).toContainEqual(['open', PART]);
    });

    it.each<Trade>(['open', 'none'])('executed, when an entry that no longer waits had ended in part before the cancel (trade: %s)', async (trade) => {
      const orderId = await restLimit(trade);
      fill(orderId, PART);
      fakeFuturesAccount.end(orderId, 'CANCELED');

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'CANCELED', trades: trade === 'none' ? [] : [['open', QUANTITY]] });
      expect(mockEmitOrderCancelled.mock.calls).toEqual([[owner.walletId, orderId]]);
    });

    it.each<Trade>(['pending', 'none'])('not confirmed, when the order is gone and cannot be read (trade: %s)', async (trade) => {
      const orderId = await restLimit(trade);
      fill(orderId, QUANTITY);
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getOrder').mockRejectedValue(EXCHANGE_FAILURE);

      expect(await cancel(orderId)).toEqual(NOT_CONFIRMED);

      expect(await rowsOf(orderId)).toEqual({ order: 'NEW', trades: trade === 'none' ? [] : [['pending', QUANTITY]] });
      expect(mockEmitOrderCancelled).not.toHaveBeenCalled();
    });

    it('not confirmed, when the cancel was accepted and what the entry executed cannot be read', async () => {
      const orderId = await restLimit();
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getOrder').mockRejectedValue(EXCHANGE_FAILURE);

      expect(await cancel(orderId)).toEqual(NOT_CONFIRMED);

      expect(await rowsOf(orderId)).toEqual({ order: 'NEW', trades: [['pending', QUANTITY]] });
    });

    it('cancelled, for a stop that still waited', async () => {
      const orderId = await restReduceOnlyStop();

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
      expect((await rowsOf(orderId)).order).toBe('CANCELED');
    });

    it('executed, for a stop that triggered before the cancel', async () => {
      fakeFuturesAccount.hold(QUANTITY, PRICE);
      const orderId = await restReduceOnlyStop();
      fakeFuturesAccount.triggerProtection(orderId, { fills: true });

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      expect((await rowsOf(orderId)).order).toBe('NEW');
    });
  });

  describe('on a live spot wallet', () => {
    beforeEach(() => useWallet('live', 'SPOT'));

    it('cancelled, when the order still waited', async () => {
      const orderId = await restLimit();

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      expect(fakeFuturesAccount.restingQuantity(orderId)).toBe(0);
      expect(await rowsOf(orderId)).toEqual({ order: 'CANCELED', trades: [['cancelled', QUANTITY]] });
    });

    it('executed, when the order filled before the cancel, and leaves the trade to its fill report', async () => {
      const orderId = await restLimit();
      fill(orderId, QUANTITY);

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'FILLED', trades: [['pending', QUANTITY]] });
    });

    it('cancelled, when the order was cancelled elsewhere before', async () => {
      const orderId = await restLimit();
      fakeFuturesAccount.end(orderId, 'CANCELED');

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'CANCELED', trades: [['cancelled', QUANTITY]] });
    });

    const fillAPart = (orderId: string): void => {
      fill(orderId, PART);
      fakeFuturesAccount.fillWithoutAReport(orderId, SECOND_PART, SECOND_PRICE);
    };

    const streamReports = (orderId: string, over: Partial<SpotExecutionReport>): Promise<void> =>
      (binanceUserStreamService as unknown as SpotStream).handleOrderUpdate(owner.walletId, {
        e: 'executionReport', s: SYMBOL, S: 'BUY', o: 'LIMIT', i: Number(orderId), q: String(QUANTITY), z: String(PART + SECOND_PART),
        L: '0', l: '0', n: '0', N: null, x: 'CANCELED', X: 'CANCELED', ...over,
      } as SpotExecutionReport);

    const expectOneOpenTradeOfThePart = async (orderId: string): Promise<void> => {
      expect(await rowsOf(orderId)).toMatchObject({ trades: [['open', PART + SECOND_PART]] });
      const [trade] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.entryOrderId, orderId));
      expect(parseFloat(trade!.entryPrice)).toBeCloseTo(AVERAGE_PRICE, 6);
    };

    it('cancelled, when a part had filled and this cancel ended the rest, and opens the part', async () => {
      const orderId = await restLimit();
      fillAPart(orderId);

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      await expectOneOpenTradeOfThePart(orderId);
      expect((await rowsOf(orderId)).order).toBe('CANCELED');
      expect(mockEmitOrderCancelled.mock.calls).toEqual([[owner.walletId, orderId]]);
    });

    it.each(['CANCELED', 'EXPIRED'] as const)('executed, when the order was %s in part before the cancel, and opens the part', async (ending) => {
      const orderId = await restLimit();
      fillAPart(orderId);
      fakeFuturesAccount.end(orderId, ending);

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      await expectOneOpenTradeOfThePart(orderId);
      expect((await rowsOf(orderId)).order).toBe(ending);
    });

    it('opens the part once when it is cancelled twice', async () => {
      const orderId = await restLimit();
      fillAPart(orderId);

      await cancel(orderId);
      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      await expectOneOpenTradeOfThePart(orderId);
    });

    it('keeps the one trade of the part when the stream reports the cancel before the answer', async () => {
      const orderId = await restLimit();
      fillAPart(orderId);
      const cancelOrder = fakeFuturesAccount.Client.prototype.cancelOrder;
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockImplementation(async function (this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
        const answer = await cancelOrder.call(this, request);
        await streamReports(orderId, {});
        return answer;
      });

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      await expectOneOpenTradeOfThePart(orderId);
    });

    it('keeps the one trade of the part when the stream reports the fill and the cancel after the answer', async () => {
      const orderId = await restLimit();
      fillAPart(orderId);

      await cancel(orderId);
      await streamReports(orderId, { x: 'TRADE', X: 'PARTIALLY_FILLED', L: String(SECOND_PRICE), l: String(SECOND_PART) });
      await streamReports(orderId, {});

      await expectOneOpenTradeOfThePart(orderId);
    });

    it('still opens the whole entry when the stream reports a complete fill', async () => {
      const orderId = await restLimit();
      fill(orderId, QUANTITY);

      await streamReports(orderId, { x: 'TRADE', X: 'FILLED', L: String(PRICE), z: String(QUANTITY), n: '0.5', N: 'USDT' });

      expect((await rowsOf(orderId)).trades).toEqual([['open', QUANTITY]]);
      const [trade] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.entryOrderId, orderId));
      expect([Number(trade!.entryPrice), Number(trade!.entryFee), trade!.commissionAsset]).toEqual([PRICE, 0.5, 'USDT']);
    });

    it.each(['cancelOrder', 'getAllOrders'] as const)('not confirmed, when a part had filled and %s gives no average price, and leaves the entry pending', async (answeredBy) => {
      const orderId = await restLimit();
      fillAPart(orderId);
      const { cancelOrder, getAllOrders } = fakeFuturesAccount.Client.prototype;
      if (answeredBy === 'getAllOrders') fakeFuturesAccount.end(orderId, 'CANCELED');
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockImplementation(async function (this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
        return { ...await cancelOrder.call(this, request), cummulativeQuoteQty: '0' };
      });
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAllOrders').mockImplementation(async function (this: InstanceType<typeof fakeFuturesAccount.Client>) {
        return (await getAllOrders.call(this)).map((order) => ({ ...order, cummulativeQuoteQty: '0' }));
      });

      expect(await cancel(orderId)).toEqual(NOT_CONFIRMED);

      expect(await rowsOf(orderId)).toEqual({ order: 'NEW', trades: [['pending', QUANTITY]] });
      expect(mockEmitOrderCancelled).not.toHaveBeenCalled();
    });

    it('not confirmed, when the cancel was accepted and what executed cannot be read', async () => {
      const orderId = await restLimit();
      fillAPart(orderId);
      const { cancelOrder } = fakeFuturesAccount.Client.prototype;
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockImplementation(async function (this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
        const { executedQty: _executedQty, ...answer } = await cancelOrder.call(this, request);
        return answer as Awaited<ReturnType<typeof cancelOrder>>;
      });
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAllOrders').mockRejectedValue(EXCHANGE_FAILURE);

      expect(await cancel(orderId)).toEqual(NOT_CONFIRMED);

      expect(await rowsOf(orderId)).toEqual({ order: 'NEW', trades: [['pending', QUANTITY]] });
    });

    it('not confirmed, when the order is gone and cannot be read', async () => {
      const orderId = await restLimit();
      fill(orderId, QUANTITY);
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAllOrders').mockRejectedValue(EXCHANGE_FAILURE);

      expect(await cancel(orderId)).toEqual(NOT_CONFIRMED);

      expect(await rowsOf(orderId)).toEqual({ order: 'NEW', trades: [['pending', QUANTITY]] });
    });
  });

  describe.each<Market>(['SPOT', 'FUTURES'])('on a paper %s wallet', (market) => {
    beforeEach(() => useWallet('paper', market));

    it('cancelled, when the order still waited', async () => {
      const orderId = await record({ orderId: 'paper-order', type: 'LIMIT', trade: 'pending' });

      expect(await cancel(orderId)).toEqual({ status: 'CANCELED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'CANCELED', trades: [['cancelled', QUANTITY]] });
    });

    it('executed, when the order filled before the cancel', async () => {
      const orderId = await record({ orderId: 'paper-order', type: 'LIMIT', trade: 'open' });
      await getTestDatabase().update(orders).set({ status: 'FILLED' }).where(eq(orders.orderId, orderId));

      expect(await cancel(orderId)).toEqual({ status: 'EXECUTED' });

      expect(await rowsOf(orderId)).toEqual({ order: 'FILLED', trades: [['open', QUANTITY]] });
    });
  });
});
