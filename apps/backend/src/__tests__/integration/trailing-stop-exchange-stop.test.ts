import type { AppNotificationPayload } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { klines, priceCache, tradeExecutions } from '../../db/schema';
import { BinanceIpBannedError } from '../../services/binance/binance-api-cache';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop-service';
import { applyStopLossUpdate } from '../../services/trailing-stop/trailing-stop-apply';
import { MISSING_STOP_SETTLE_MS } from '../../services/trailing-stop/trailing-stop-missing-order';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const INITIAL_STOP = 95;
const TRAILED_STOP = 108.625;
const TAKE_PROFIT = 120;
const MARK_PRICE = 119;
const TICK_SIZE = 0.001;
const KLINE_INTERVAL = '30m';
const KLINE_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const KLINE_HALF_RANGE = 0.1;
const POSITION_AGE_MS = 10 * TIME_MS.HOUR;
const EXCHANGE_REJECTION = 'Order would immediately trigger.';
const EXCHANGE_UNREACHABLE = 'Network timeout';
const FURTHER_TRAILED_STOP = 110;
const BAN_WAIT_SECONDS = 60;
const PAPER_STOP_ID = 'paper-stop-1';

const exchange = createFakeFuturesExchange();
const tradeNotices = vi.hoisted(() => [] as unknown[]);
const notifications = vi.hoisted(() => [] as Array<{ walletId: string; notification: AppNotificationPayload }>);

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({
    emitNotification: (walletId: string, notification: AppNotificationPayload) => {
      notifications.push({ walletId, notification });
    },
    emitTradeNotification: (_walletId: string, notice: unknown) => {
      tradeNotices.push(notice);
    },
    emitPositionUpdate: () => undefined,
    emitRiskAlert: () => undefined,
  }),
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: TICK_SIZE }]]),
  }),
}));

const placeExchangeStop = (triggerPrice: number) =>
  exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: String(triggerPrice), quantity: QUANTITY, reduceOnly: true });

type LinkedStop = { stopLossAlgoId?: string; stopLossOrderId?: string };

const openPositionOn = async (walletType: 'live' | 'testnet' | 'paper', linkedStop: LinkedStop = {}) => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = walletType === 'paper'
    ? await createTestWallet({ userId: user.id, walletType })
    : await createTestWallet({ userId: user.id, walletType, apiKey: `${walletType}-key`, apiSecret: `${walletType}-secret` });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    status: 'open',
    marketType: 'FUTURES',
    ...(linkedStop.stopLossAlgoId || linkedStop.stopLossOrderId ? { stopLoss: String(INITIAL_STOP), ...linkedStop } : {}),
  });
  return { caller: createAuthenticatedCaller(user, session), execution };
};

const openLivePosition = (linkedStop: LinkedStop = {}) => openPositionOn('live', linkedStop);

const readExecution = async (id: string) => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

const storedStop = (stored: { stopLoss: string | null }): number | null =>
  stored.stopLoss === null ? null : parseFloat(stored.stopLoss);

const openLivePositionWithExchangeStop = async () => {
  const previousStop = placeExchangeStop(INITIAL_STOP);
  const { caller, execution } = await openLivePosition({ stopLossAlgoId: previousStop.algoId });
  return { caller, execution, previousStop };
};

const seedMarketAt = async (price: number): Promise<void> => {
  const now = Date.now();
  const db = getTestDatabase();
  await db.insert(klines).values(
    Array.from({ length: SEEDED_KLINES }, (_, index) => {
      const openTime = now - (SEEDED_KLINES - index) * KLINE_INTERVAL_MS;
      return {
        symbol: SYMBOL,
        interval: KLINE_INTERVAL,
        marketType: 'FUTURES' as const,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + KLINE_INTERVAL_MS - 1),
        open: String(price),
        high: String(price + KLINE_HALF_RANGE),
        low: String(price - KLINE_HALF_RANGE),
        close: String(price),
        volume: '1000',
      };
    }),
  );
  await db.insert(priceCache).values({ symbol: `${SYMBOL}_FUTURES`, price: String(price), timestamp: new Date(now) });
};

const openLivePositionReadyToTrail = async () => {
  const { execution, previousStop } = await openLivePositionWithExchangeStop();
  await getTestDatabase()
    .update(tradeExecutions)
    .set({ takeProfit: String(TAKE_PROFIT), openedAt: new Date(Date.now() - POSITION_AGE_MS) })
    .where(eq(tradeExecutions.id, execution.id));
  await seedMarketAt(MARK_PRICE);
  return { execution, previousStop };
};

describe('trailing stop against the stop that lives on the exchange', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    notifications.length = 0;
    tradeNotices.length = 0;
  });

  it('moves the exchange stop of a live position whose stop was set from the chart', async () => {
    const { caller, execution } = await openLivePosition();
    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: INITIAL_STOP });

    await applyStopLossUpdate({ execution: await readExecution(execution.id), newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
    expect(storedStop(stored)).toBe(TRAILED_STOP);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
  });

  it('moves the exchange stop of a live position whose row carries the algo id without the algo order kind', async () => {
    const previousStop = placeExchangeStop(INITIAL_STOP);
    const { execution } = await openLivePosition({ stopLossAlgoId: previousStop.algoId });
    expect(execution.stopLossIsAlgo).toBe(false);

    await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
    expect(storedStop(stored)).toBe(TRAILED_STOP);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
    expect(stored.stopLossIsAlgo).toBe(true);
  });

  it('replaces a stored regular stop order by an algo stop and records the new kind', async () => {
    const { execution } = await openLivePosition({ stopLossOrderId: exchange.placeRegularOrder() });

    await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchange.openRegularOrderIds()).toEqual([]);
    expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
    expect(storedStop(stored)).toBe(TRAILED_STOP);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
    expect(stored.stopLossOrderId).toBeNull();
    expect(stored.stopLossIsAlgo).toBe(true);
  });

  describe('by wallet type', () => {
    it('moves the exchange stop of a testnet position like a live one', async () => {
      const previousStop = placeExchangeStop(INITIAL_STOP);
      const { execution } = await openPositionOn('testnet', { stopLossAlgoId: previousStop.algoId });

      await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

      const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
      expect(exchangeStops[0]?.algoId).not.toBe(previousStop.algoId);
      expect(storedStop(stored)).toBe(TRAILED_STOP);
      expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
    });

    it('moves only the stored stop of a paper position and sends nothing to the exchange', async () => {
      const { execution } = await openPositionOn('paper', { stopLossAlgoId: PAPER_STOP_ID });

      await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

      const stored = await readExecution(execution.id);
      expect(exchange.openCountAfterEachRequest('STOP_MARKET')).toEqual([]);
      expect(storedStop(stored)).toBe(TRAILED_STOP);
      expect(stored.stopLossAlgoId).toBe(PAPER_STOP_ID);
    });
  });

  describe('while the stop is being moved', () => {
    it('never leaves the position without a stop on the exchange', async () => {
      const { execution } = await openLivePositionWithExchangeStop();

      await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

      const stopCounts = exchange.openCountAfterEachRequest('STOP_MARKET');
      expect(stopCounts.length).toBeGreaterThan(0);
      expect(Math.min(...stopCounts)).toBeGreaterThanOrEqual(1);
      expect(exchange.openAlgoOrders('STOP_MARKET').map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
    });

    it('moves the exchange stop and reports the update on a trailing pass', async () => {
      const { execution, previousStop } = await openLivePositionReadyToTrail();

      const updates = await trailingStopService.updateTrailingStops();

      const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      expect(updates.map((update) => update.executionId)).toEqual([execution.id]);
      expect(exchangeStops).toHaveLength(1);
      expect(exchangeStops[0]?.algoId).not.toBe(previousStop.algoId);
      expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
      expect(storedStop(stored)).toBeGreaterThan(INITIAL_STOP);
      expect(Math.abs((storedStop(stored) ?? 0) - parseFloat(exchangeStops[0]?.triggerPrice ?? '0'))).toBeLessThanOrEqual(TICK_SIZE);
      expect(stored.trailingActivatedAt).not.toBeNull();
    });

    it('stores the new stop when the old one cannot be cancelled', async () => {
      const { execution, previousStop } = await openLivePositionWithExchangeStop();
      exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));

      await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

      const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      const newStop = exchangeStops.find((order) => order.algoId !== previousStop.algoId);
      expect(exchangeStops).toHaveLength(2);
      expect(newStop?.triggerPrice).toBe(String(TRAILED_STOP));
      expect(stored.stopLossAlgoId).toBe(newStop?.algoId);
      expect(storedStop(stored)).toBe(TRAILED_STOP);
      expect(notifications).toEqual([{
        walletId: execution.walletId,
        notification: {
          type: 'error',
          title: 'Old stop loss still on the exchange',
          message: `BTCUSDT: the new stop loss is in place, but the old order at ${INITIAL_STOP} (id ${previousStop.algoId}) could not be cancelled. The app will try again 3 times over the next few minutes.`,
          translation: { key: 'oldStopStillOpen', params: { symbol: SYMBOL, orderId: previousStop.algoId, price: String(INITIAL_STOP) } },
        },
      }]);
    });
  });

  describe('the notice of a trailing stop that could not be moved', () => {
    const notMovedNotice = (walletId: string, stopOnTheExchange: number, reason: string) => ({
      walletId,
      notification: {
        type: 'error',
        title: 'Trailing stop not moved',
        message: `BTCUSDT: the trailing stop could not move the stop loss. It stays at ${stopOnTheExchange} on the exchange, and the app will keep trying. Reason: ${reason}`,
        translation: { key: 'trailingStopNotMoved', params: { symbol: SYMBOL, price: String(stopOnTheExchange), reason } },
      },
    });

    it('is sent once while the move keeps failing, with the row at the price that rests on the exchange', async () => {
      const { execution } = await openLivePositionWithExchangeStop();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

      const firstMove = await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });
      const secondMove = await applyStopLossUpdate({ execution, newStopLoss: FURTHER_TRAILED_STOP, oldStopLoss: INITIAL_STOP });

      expect([firstMove, secondMove]).toEqual([false, false]);
      expect(notifications).toEqual([notMovedNotice(execution.walletId, INITIAL_STOP, EXCHANGE_REJECTION)]);
      expect(exchange.openAlgoOrders('STOP_MARKET').map((order) => order.triggerPrice)).toEqual([String(INITIAL_STOP)]);
      expect(storedStop(await readExecution(execution.id))).toBe(INITIAL_STOP);
    });

    it('is sent again for a failure that comes after a successful move', async () => {
      const { execution } = await openLivePositionWithExchangeStop();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));
      await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });
      exchange.acceptNewOrders();
      await applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });
      expect(notifications).toHaveLength(1);

      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));
      await applyStopLossUpdate({ execution: await readExecution(execution.id), newStopLoss: FURTHER_TRAILED_STOP, oldStopLoss: TRAILED_STOP });

      expect(notifications).toEqual([
        notMovedNotice(execution.walletId, INITIAL_STOP, EXCHANGE_REJECTION),
        notMovedNotice(execution.walletId, TRAILED_STOP, EXCHANGE_REJECTION),
      ]);
    });

    it('is sent for each position that fails', async () => {
      const first = await openLivePositionWithExchangeStop();
      const second = await openLivePositionWithExchangeStop();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

      await applyStopLossUpdate({ execution: first.execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });
      await applyStopLossUpdate({ execution: second.execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

      expect(notifications.map(({ walletId }) => walletId)).toEqual([first.execution.walletId, second.execution.walletId]);
    });

    it('is not sent for a position that has a stop price and no stop order, and is still sent once an order rests there', async () => {
      const { execution } = await openLivePosition();
      const database = getTestDatabase();
      await database.update(tradeExecutions).set({ stopLoss: String(INITIAL_STOP) }).where(eq(tradeExecutions.id, execution.id));
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

      await applyStopLossUpdate({ execution: await readExecution(execution.id), newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });
      expect(notifications).toEqual([]);

      const placedLater = placeExchangeStop(INITIAL_STOP);
      await database.update(tradeExecutions).set({ stopLoss: String(INITIAL_STOP), stopLossAlgoId: placedLater.algoId }).where(eq(tradeExecutions.id, execution.id));
      await applyStopLossUpdate({ execution: await readExecution(execution.id), newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });
      expect(notifications).toEqual([notMovedNotice(execution.walletId, INITIAL_STOP, EXCHANGE_REJECTION)]);
    });

    it('is sent when a ban stops the move, and the ban still reaches the caller', async () => {
      const { execution } = await openLivePositionWithExchangeStop();
      const ban = new BinanceIpBannedError(BAN_WAIT_SECONDS);
      exchange.rejectNewOrders(ban);

      await expect(applyStopLossUpdate({ execution, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP })).rejects.toBe(ban);

      expect(notifications).toEqual([notMovedNotice(execution.walletId, INITIAL_STOP, ban.message)]);
    });
  });

  describe('when the exchange rejects the new stop', () => {
    it('keeps the stop that protects the position and leaves the stored stop untouched', async () => {
      const { execution, previousStop } = await openLivePositionWithExchangeStop();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

      await applyStopLossUpdate({
        execution,
        newStopLoss: TRAILED_STOP,
        oldStopLoss: INITIAL_STOP,
        isFirstActivation: true,
        currentExtremePrice: MARK_PRICE,
      });

      const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      expect(exchangeStops.map((order) => [order.algoId, order.triggerPrice])).toEqual([[previousStop.algoId, String(INITIAL_STOP)]]);
      expect(storedStop(stored)).toBe(INITIAL_STOP);
      expect(stored.stopLossAlgoId).toBe(previousStop.algoId);
      expect(stored.trailingActivatedAt).toBeNull();
      expect(stored.highestPriceSinceTrailingActivation).toBeNull();
    });

    it('reports no update and moves nothing on a trailing pass', async () => {
      const { execution, previousStop } = await openLivePositionReadyToTrail();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

      const updates = await trailingStopService.updateTrailingStops();

      const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      expect(updates).toEqual([]);
      expect(exchangeStops.map((order) => [order.algoId, order.triggerPrice])).toEqual([[previousStop.algoId, String(INITIAL_STOP)]]);
      expect(storedStop(stored)).toBe(INITIAL_STOP);
      expect(stored.stopLossAlgoId).toBe(previousStop.algoId);
      expect(stored.trailingActivatedAt).toBeNull();
    });

    it('fails a stop edit from the chart and keeps the previous stop on the exchange and in the row', async () => {
      const { caller, execution, previousStop } = await openLivePositionWithExchangeStop();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

      await expect(caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: TRAILED_STOP })).rejects.toThrow(EXCHANGE_REJECTION);

      const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      expect(exchangeStops.map((order) => [order.algoId, order.triggerPrice])).toEqual([[previousStop.algoId, String(INITIAL_STOP)]]);
      expect(storedStop(stored)).toBe(INITIAL_STOP);
      expect(stored.stopLossAlgoId).toBe(previousStop.algoId);
    });
  });

  describe('a position that trails and has no stop order', () => {
    const nothingToMoveNotice = (walletId: string) => ({
      walletId,
      notification: {
        type: 'warning',
        title: 'Trailing stop has nothing to move',
        message: 'BTCUSDT: trailing is on, but this position has no stop loss on the exchange. Set a stop loss and the trailing will move it.',
        translation: { key: 'trailingStopWithoutStop', params: { symbol: SYMBOL } },
      },
    });

    const update = (executionId: string, values: Partial<typeof tradeExecutions.$inferInsert>) =>
      getTestDatabase().update(tradeExecutions).set(values).where(eq(tradeExecutions.id, executionId));

    const openTrailingPositionWithoutStopOrder = async (walletType: 'live' | 'testnet' | 'paper', stopLoss: string | null = String(INITIAL_STOP)) => {
      const position = await openPositionOn(walletType);
      await update(position.execution.id, { stopLoss, takeProfit: String(TAKE_PROFIT), openedAt: new Date(Date.now() - POSITION_AGE_MS) });
      await seedMarketAt(MARK_PRICE);
      return position;
    };

    const trailingPass = () => trailingStopService.updateTrailingStops();

    const letTimePass = async (elapsedMs: number) => {
      vi.setSystemTime(Date.now() + elapsedMs);
      await getTestDatabase().update(priceCache).set({ timestamp: new Date() });
    };

    const passAfter = async (elapsedMs: number) => {
      await letTimePass(elapsedMs);
      return trailingPass();
    };

    const requestToTheInternet = vi.fn();

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      requestToTheInternet.mockReset().mockRejectedValue(new Error('No network in this test'));
      vi.stubGlobal('fetch', requestToTheInternet);
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      expect(requestToTheInternet).not.toHaveBeenCalled();
    });

    it.each<{ walletType: 'live' | 'testnet'; stopLoss: string | null; cause: string }>([
      { walletType: 'live', stopLoss: String(INITIAL_STOP), cause: 'was refused at the entry' },
      { walletType: 'live', stopLoss: null, cause: 'was removed by hand' },
      { walletType: 'testnet', stopLoss: String(INITIAL_STOP), cause: 'was refused at the entry' },
    ])('is left as it is and announced once on a $walletType wallet when the stop $cause', async ({ walletType, stopLoss }) => {
      const { execution } = await openTrailingPositionWithoutStopOrder(walletType, stopLoss);

      const updates = [...(await trailingPass()), ...(await passAfter(MISSING_STOP_SETTLE_MS)), ...(await passAfter(MISSING_STOP_SETTLE_MS))];

      const stored = await readExecution(execution.id);
      expect(updates).toEqual([]);
      expect(storedStop(stored)).toBe(stopLoss === null ? null : INITIAL_STOP);
      expect(stored.trailingActivatedAt).toBeNull();
      expect(stored.highestPriceSinceTrailingActivation).toBeNull();
      expect(exchange.openAlgoOrders('STOP_MARKET')).toEqual([]);
      expect(tradeNotices).toEqual([]);
      expect(notifications).toEqual([nothingToMoveNotice(execution.walletId)]);
    });

    it('is not announced before the settle time has passed', async () => {
      await openTrailingPositionWithoutStopOrder('live');

      await trailingPass();
      await passAfter(MISSING_STOP_SETTLE_MS - 1);

      expect(notifications).toEqual([]);
    });

    it.each<{ cause: string; values: Partial<typeof tradeExecutions.$inferInsert> }>([
      { cause: 'its stop was triggered', values: { exitReason: 'STOP_LOSS' } },
      { cause: 'it closed since the pass read it', values: { status: 'closed' } },
      { cause: 'its stop was placed since the pass read it', values: { stopLossAlgoId: 'placed-meanwhile' } },
    ])('is not announced when $cause', async ({ values }) => {
      const { execution } = await openTrailingPositionWithoutStopOrder('live');
      const readByThePass = await readExecution(execution.id);
      await applyStopLossUpdate({ execution: readByThePass, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });
      await update(execution.id, values);
      await letTimePass(MISSING_STOP_SETTLE_MS);

      const applied = await applyStopLossUpdate({ execution: readByThePass, newStopLoss: TRAILED_STOP, oldStopLoss: INITIAL_STOP });

      expect(applied).toBe(false);
      expect(notifications).toEqual([]);
    });

    it('trails from the first pass after the owner sets a stop within the settle time, and is never announced', async () => {
      const { caller, execution } = await openTrailingPositionWithoutStopOrder('live', null);
      await trailingPass();
      await letTimePass(MISSING_STOP_SETTLE_MS / 2);
      await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: INITIAL_STOP });
      const stopSetAt = Date.now();

      const updates = await trailingPass();
      await passAfter(MISSING_STOP_SETTLE_MS);

      const stored = await readExecution(execution.id);
      const [exchangeStop, ...otherStops] = exchange.openAlgoOrders('STOP_MARKET');
      expect(updates.map(({ executionId, isFirstActivation }) => [executionId, isFirstActivation])).toEqual([[execution.id, true]]);
      expect(otherStops).toEqual([]);
      expect(Number(exchangeStop?.triggerPrice)).toBeGreaterThan(INITIAL_STOP);
      expect(stored.stopLossAlgoId).toBe(exchangeStop?.algoId);
      expect(stored.trailingActivatedAt?.getTime()).toBeGreaterThanOrEqual(stopSetAt);
      expect(parseFloat(stored.highestPriceSinceTrailingActivation ?? '0')).toBe(MARK_PRICE);
      expect(notifications).toEqual([]);
    });

    it('waits the whole settle time again when a stop order appeared and went away', async () => {
      const { execution } = await openTrailingPositionWithoutStopOrder('live');
      await trailingPass();
      await update(execution.id, { stopLossAlgoId: placeExchangeStop(TRAILED_STOP).algoId, stopLoss: String(MARK_PRICE) });
      await trailingPass();
      await update(execution.id, { stopLossAlgoId: null, stopLoss: String(INITIAL_STOP) });

      await passAfter(MISSING_STOP_SETTLE_MS);
      expect(notifications).toEqual([]);

      await passAfter(MISSING_STOP_SETTLE_MS);
      expect(notifications).toEqual([nothingToMoveNotice(execution.walletId)]);
    });

    it('is announced again when a stop order appeared after the notice and went away', async () => {
      const { execution } = await openTrailingPositionWithoutStopOrder('live');
      await trailingPass();
      await passAfter(MISSING_STOP_SETTLE_MS);
      await update(execution.id, { stopLossAlgoId: placeExchangeStop(TRAILED_STOP).algoId, stopLoss: String(MARK_PRICE) });
      await trailingPass();
      await update(execution.id, { stopLossAlgoId: null, stopLoss: String(INITIAL_STOP) });
      expect(notifications).toHaveLength(1);

      await trailingPass();
      await passAfter(MISSING_STOP_SETTLE_MS);

      expect(notifications).toEqual([nothingToMoveNotice(execution.walletId), nothingToMoveNotice(execution.walletId)]);
    });

    it('still moves the stored stop on a paper wallet', async () => {
      const { execution } = await openTrailingPositionWithoutStopOrder('paper');

      const updates = await trailingPass();

      expect(updates).toHaveLength(1);
      expect(storedStop(await readExecution(execution.id))).toBeGreaterThan(INITIAL_STOP);
      expect(tradeNotices).toHaveLength(1);
      expect(notifications).toEqual([]);
    });
  });
});
