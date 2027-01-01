import type { WebsocketClient } from 'binance';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, wallets, type TradeExecution } from '../../db/schema';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const EXIT_PRICE = '95';
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const LIQUIDATION_PRICE = '41';
const PENDING_ORDER_ID = '912345670001';
const REDUCING_ORDER_ID = 912_345_670_003;
const FIRST_OPENING = Date.UTC(2026, 0, 15, 12);
const MINUTE = 60_000;
const SECOND = 1_000;
const SECONDS_LEFT_TO_THE_STREAM = 15;

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 5 });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 0.1, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

import { binanceFuturesUserStreamService as stream } from '../../services/binance/binance-futures-user-stream';
import { logger } from '../../logging/logger';
import { PositionSyncService } from '../../services/position-sync/position-sync';
import { RESIZE_DEBOUNCE_MS } from '../../services/user-stream/protection-resize-scheduler';
import { resizeProtection } from '../../services/user-stream/resize-protection';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

type Side = 'LONG' | 'SHORT';

interface PositionHeld {
  positionAmt: string;
  entryPrice?: string;
  positionSide?: 'BOTH' | Side;
  changedAt?: number;
}

const openSizes = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'): number[] =>
  exchange.openAlgoOrders(type).map((order) => parseFloat(String(order.quantity))).sort();

describe('position sync of several open entries on one side', () => {
  let walletId: string;
  let userId: string;
  let sync: PositionSyncService;
  let resizes: Array<Promise<unknown>>;
  let entriesOpened: number;

  const openEntry = async (quantity: string, options: { side?: Side; entryPrice?: string; isProtected?: boolean } = {}): Promise<TradeExecution> => {
    const { side = 'LONG', entryPrice = ENTRY_PRICE, isProtected = true } = options;
    const place = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string) =>
      api.placeAlgoOrder({ symbol: SYMBOL, side: side === 'LONG' ? 'SELL' : 'BUY', type, triggerPrice, quantity, reduceOnly: true });
    const protection = isProtected
      ? { stopLoss: STOP_PRICE, takeProfit: TARGET_PRICE, stopLossAlgoId: place('STOP_MARKET', STOP_PRICE), takeProfitAlgoId: place('TAKE_PROFIT_MARKET', TARGET_PRICE) }
      : {};
    const entry = await createTestTradeExecution({ userId, walletId, symbol: SYMBOL, side, entryPrice, quantity, leverage: 5, ...protection });
    entriesOpened += 1;
    await getTestDatabase()
      .update(tradeExecutions)
      .set({ openedAt: new Date(FIRST_OPENING + entriesOpened * MINUTE), liquidationPrice: LIQUIDATION_PRICE })
      .where(eq(tradeExecutions.id, entry.id));
    return entry;
  };

  const letTheExchangeHold = (...positions: PositionHeld[]): void => {
    const [first] = positions;
    api.leaveOnExchange(first?.positionAmt ?? '0');
    vi.spyOn(api.apiClient, 'getPositionsV3').mockResolvedValue(
      positions.map(({ positionAmt, entryPrice = ENTRY_PRICE, positionSide = 'BOTH', changedAt = 0 }) => ({
        symbol: SYMBOL, positionSide, positionAmt, entryPrice, breakEvenPrice: entryPrice, markPrice: ENTRY_PRICE, unRealizedProfit: '0',
        liquidationPrice: LIQUIDATION_PRICE, isolatedMargin: '0', notional: '0', isolatedWallet: '0', updateTime: changedAt,
      })) as never,
    );
  };

  const readRows = () =>
    getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId)).orderBy(asc(tradeExecutions.openedAt));

  const readEntries = async () =>
    (await readRows()).map((row) => ({ id: row.id, status: row.status, quantity: parseFloat(row.quantity), entryPrice: parseFloat(row.entryPrice) }));

  const open = ({ id }: TradeExecution, quantity: number, entryPrice = 100) => ({ id, status: 'open', quantity, entryPrice });
  const closed = ({ id }: TradeExecution, quantity: number, entryPrice = 100) => ({ id, status: 'closed', quantity, entryPrice });

  const syncPositions = async (): Promise<void> => {
    const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
    const result = await sync.syncWallet(wallet!);
    expect(result.errors).toEqual([]);
    await Promise.all(resizes);
  };

  const recordStopFill = (quantity: string): void =>
    api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity, realizedPnl: '-0.01', commission: '0.0001' });

  const reductionReport = (quantity: string): FuturesOrderUpdate => ({
    e: 'ORDER_TRADE_UPDATE',
    E: Date.now(),
    T: Date.now(),
    o: {
      s: SYMBOL, c: 'x-app', S: 'SELL', o: 'MARKET', f: 'GTC', q: quantity, p: '0', ap: EXIT_PRICE, sp: '0', x: 'TRADE', X: 'FILLED',
      i: REDUCING_ORDER_ID, l: quantity, z: quantity, L: EXIT_PRICE, n: '0.0001', N: 'USDT', T: Date.now(), t: 1, rp: '-0.01', ps: 'BOTH',
    },
  });

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
    entriesOpened = 0;
    resizes = [];
    sync = new PositionSyncService();
    vi.spyOn(stream, 'scheduleProtectionResize').mockImplementation((executionId, wallet, symbol) => {
      resizes.push(resizeProtection({ ctx: stream, executionId, walletId: wallet, symbol }));
    });
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    userId = user.id;
    walletId = wallet.id;
    stream.connections.set(walletId, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
  });

  afterEach(async () => {
    stream.connections.delete(walletId);
    vi.restoreAllMocks();
    await Promise.all(resizes);
  });

  it('changes nothing, cycle after cycle, while the entries add up to the position', async () => {
    const older = await openEntry('0.002', { entryPrice: '90' });
    const newer = await openEntry('0.003', { entryPrice: '110' });
    letTheExchangeHold({ positionAmt: '0.005', entryPrice: '102' });
    const rows = await readRows();

    await syncPositions();
    await syncPositions();

    expect(await readRows()).toEqual(rows);
    expect(rows.map(({ id }) => id)).toEqual([older.id, newer.id]);
    expect(openSizes('STOP_MARKET')).toEqual([0.002, 0.003]);
    expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.002, 0.003]);
  });

  it('gives the leverage and the liquidation price of the position to every entry', async () => {
    const older = await openEntry('0.002');
    const newer = await openEntry('0.003');
    await getTestDatabase().update(tradeExecutions).set({ leverage: 1, liquidationPrice: null }).where(eq(tradeExecutions.id, older.id));
    await getTestDatabase().update(tradeExecutions).set({ liquidationPrice: '30' }).where(eq(tradeExecutions.id, newer.id));
    letTheExchangeHold({ positionAmt: '0.005' });

    await syncPositions();

    expect((await readRows()).map(({ leverage, liquidationPrice }) => [leverage, parseFloat(liquidationPrice!)])).toEqual([[5, 41], [5, 41]]);
    expect(stream.scheduleProtectionResize).not.toHaveBeenCalled();
  });

  describe('when the exchange holds less', () => {
    it('takes a small difference from the oldest entry, resizes its stop and target, and says what has no result', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      letTheExchangeHold({ positionAmt: '0.004' });
      const warn = vi.spyOn(logger, 'warn');

      await syncPositions();

      expect(await readEntries()).toEqual([open(older, 0.001), open(newer, 0.003)]);
      expect(openSizes('STOP_MARKET')).toEqual([0.001, 0.003]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.001, 0.003]);
      expect((await readRows()).map(({ partialClosePnl }) => parseFloat(partialClosePnl ?? '0'))).toEqual([0, 0]);
      expect(warn).toHaveBeenCalledWith(
        { walletId, symbol: SYMBOL, side: 'LONG', executionId: older.id, quantityWithoutResult: 0.001 },
        expect.stringContaining('no profit or loss booked'),
      );
    });

    it('closes the oldest entry with the price of the fills, takes the rest from the next, and leaves no order of the closed one', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      recordStopFill('0.003');
      letTheExchangeHold({ positionAmt: '0.002' });

      await syncPositions();

      expect(await readEntries()).toEqual([closed(older, 0.002), open(newer, 0.002)]);
      expect(openSizes('STOP_MARKET')).toEqual([0.002]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.002]);
      const [row] = await readRows();
      expect(row).toMatchObject({ exitReason: 'ORPHANED_POSITION', exitSource: 'SYNC', stopLossAlgoId: null });
      expect(parseFloat(row!.exitPrice!)).toBe(95);
    });

    it('closes an entry without a price or a result when its fills are not found', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      letTheExchangeHold({ positionAmt: '0.003' });

      await syncPositions();

      expect(await readEntries()).toEqual([closed(older, 0.002), open(newer, 0.003)]);
      expect((await readRows())[0]).toMatchObject({ exitReason: 'SYNC_INCOMPLETE', exitPrice: null, pnl: null });
    });

    it.each(['stopLossAlgoId', 'takeProfitAlgoId'] as const)('closes the entry whose own order filled first: %s', async (leg) => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      await api.fireAlgoOrder(newer[leg]!, '0.003');
      letTheExchangeHold({ positionAmt: '0.002' });

      await syncPositions();

      expect(await readEntries()).toEqual([open(older, 0.002), closed(newer, 0.003)]);
      expect(openSizes('STOP_MARKET')).toEqual([0.002]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.002]);
    });

    it('closes the entry whose own regular order filled first', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003', { isProtected: false });
      const takeProfitOrderId = api.placeRegularOrder({ reduceOnly: true });
      await getTestDatabase().update(tradeExecutions).set({ takeProfitOrderId }).where(eq(tradeExecutions.id, newer.id));
      await api.fillRegularOrder(takeProfitOrderId, '0.003');
      letTheExchangeHold({ positionAmt: '0.002' });

      await syncPositions();

      expect(await readEntries()).toEqual([open(older, 0.002), closed(newer, 0.003)]);
    });

    it.each([
      ['was cancelled', (algoId: string) => api.endAlgoOrderUnfilled(algoId, 'CANCELED')],
      ['fired and filled nothing', (algoId: string) => api.fireAlgoOrder(algoId, '0')],
    ])('does not close first an entry whose own stop %s', async (_end, endTheStop) => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      await endTheStop(newer.stopLossAlgoId!);
      letTheExchangeHold({ positionAmt: '0.003' });

      await syncPositions();

      expect(await readEntries()).toEqual([closed(older, 0.002), open(newer, 0.003)]);
    });

    it.each([
      ['the open orders', () => api.failOpenOrderReads(new Error('exchange unavailable'))],
      ['its own stop', () => api.failOrderLookups(new Error('exchange unavailable'))],
      ['the order its stop placed', () => vi.spyOn(api.apiClient, 'getOrder').mockRejectedValue(new Error('exchange unavailable'))],
    ])('changes nothing when the read of %s fails', async (_read, fail) => {
      await openEntry('0.002');
      const newer = await openEntry('0.003');
      await api.fireAlgoOrder(newer.stopLossAlgoId!, '0.003');
      letTheExchangeHold({ positionAmt: '0.002' });
      fail();
      const rows = await readRows();

      await syncPositions();

      expect(await readRows()).toEqual(rows);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.002, 0.003]);
    });

    it('changes nothing when an entry changed while the exchange was read', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      letTheExchangeHold({ positionAmt: '0.003' });
      const held = api.holdNextOpenOrdersRead();

      const running = syncPositions();
      await held.reached;
      await getTestDatabase().update(tradeExecutions).set({ quantity: '0.001' }).where(eq(tradeExecutions.id, newer.id));
      held.release();
      await running;

      expect(await readEntries()).toEqual([open(older, 0.002), open(newer, 0.001)]);
      expect(stream.scheduleProtectionResize).not.toHaveBeenCalled();
      expect(openSizes('STOP_MARKET')).toEqual([0.002, 0.003]);
    });
  });

  describe('when the stop or target of an entry changes while the exchange is read', () => {
    const typeOf = { stopLossAlgoId: 'STOP_MARKET', takeProfitAlgoId: 'TAKE_PROFIT_MARKET' } as const;
    const levelOf = { stopLossAlgoId: 'stopLoss', takeProfitAlgoId: 'takeProfit' } as const;
    const movedPriceOf = { stopLossAlgoId: '97', takeProfitAlgoId: '118' } as const;
    type Leg = keyof typeof typeOf;

    const syncWhile = async (change: () => Promise<void>): Promise<void> => {
      const held = api.holdNextOpenOrdersRead();
      const running = syncPositions();
      await held.reached;
      await change();
      held.release();
      await running;
    };

    const linkNewOrder = async (entry: TradeExecution, leg: Leg): Promise<string> => {
      const triggerPrice = movedPriceOf[leg];
      const algoId = api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: typeOf[leg], triggerPrice, quantity: entry.quantity, reduceOnly: true });
      await getTestDatabase().update(tradeExecutions).set({ [leg]: algoId, [levelOf[leg]]: triggerPrice }).where(eq(tradeExecutions.id, entry.id));
      return algoId;
    };

    const openIds = (): string[] => [...exchange.openAlgoOrders('STOP_MARKET'), ...exchange.openAlgoOrders('TAKE_PROFIT_MARKET')].map(({ algoId }) => String(algoId)).sort();
    const idsOf = ({ stopLossAlgoId, takeProfitAlgoId }: TradeExecution): string[] => [stopLossAlgoId!, takeProfitAlgoId!].sort();

    it.each(['stopLossAlgoId', 'takeProfitAlgoId'] as const)('leaves no order of the closed entry when its order was replaced: %s', async (leg) => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      letTheExchangeHold({ positionAmt: '0.003' });

      await syncWhile(async () => {
        await linkNewOrder(older, leg);
        await api.endAlgoOrderUnfilled(older[leg]!, 'CANCELED');
      });

      expect(await readEntries()).toEqual([closed(older, 0.002), open(newer, 0.003)]);
      expect(openIds()).toEqual(idsOf(newer));
    });

    it.each(['stopLossAlgoId', 'takeProfitAlgoId'] as const)('leaves no order of the closed entry when it had none and got its first: %s', async (leg) => {
      const older = await openEntry('0.002', { isProtected: false });
      const newer = await openEntry('0.003');
      letTheExchangeHold({ positionAmt: '0.003' });

      await syncWhile(async () => void (await linkNewOrder(older, leg)));

      expect(await readEntries()).toEqual([closed(older, 0.002), open(newer, 0.003)]);
      expect(openIds()).toEqual(idsOf(newer));
    });

    it('keeps the new stop of the entry that stays open', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      letTheExchangeHold({ positionAmt: '0.003' });
      let newStop = '';

      await syncWhile(async () => {
        newStop = await linkNewOrder(newer, 'stopLossAlgoId');
        await api.endAlgoOrderUnfilled(newer.stopLossAlgoId!, 'CANCELED');
      });

      expect(await readEntries()).toEqual([closed(older, 0.002), open(newer, 0.003)]);
      expect(openIds()).toEqual([newStop, newer.takeProfitAlgoId!].sort());
      expect((await readRows())[1]!.stopLossAlgoId).toBe(newStop);
    });
  });

  describe('when the reduction is seconds old', () => {
    const reduceSecondsAgo = (secondsAgo: number): void => letTheExchangeHold({ positionAmt: '0.004', changedAt: Date.now() - secondsAgo * SECOND });

    it('leaves it to the user stream, whose late report reduces the entry once', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      reduceSecondsAgo(2);

      await syncPositions();
      expect(await readEntries()).toEqual([open(older, 0.002), open(newer, 0.003)]);

      await handleOrderUpdate(stream, walletId, reductionReport('0.001'));
      await syncPositions();

      expect(await readEntries()).toEqual([open(older, 0.001), open(newer, 0.003)]);
      expect(openSizes('STOP_MARKET')).toEqual([0.001, 0.003]);
    });

    it('changes nothing after the user stream already reduced the entry', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      reduceSecondsAgo(2);
      await handleOrderUpdate(stream, walletId, reductionReport('0.001'));
      const resizesOfTheStream = vi.mocked(stream.scheduleProtectionResize).mock.calls.map(([executionId]) => executionId);

      await syncPositions();
      reduceSecondsAgo(60);
      await syncPositions();

      expect(await readEntries()).toEqual([open(older, 0.001), open(newer, 0.003)]);
      expect(resizesOfTheStream).toEqual([older.id]);
      expect(stream.scheduleProtectionResize).toHaveBeenCalledTimes(1);
    });

    it('takes it over once the user stream had its time', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      reduceSecondsAgo(SECONDS_LEFT_TO_THE_STREAM + 1);

      await syncPositions();

      expect(await readEntries()).toEqual([open(older, 0.001), open(newer, 0.003)]);
    });
  });

  describe('when the exchange holds more', () => {
    it('adds the difference to the oldest entry at the price that keeps the average of the exchange, and resizes its stop and target', async () => {
      const older = await openEntry('0.002', { entryPrice: '100' });
      const newer = await openEntry('0.003', { entryPrice: '110' });
      letTheExchangeHold({ positionAmt: '0.007', entryPrice: '108' });

      await syncPositions();

      const [first, second] = await readEntries();
      expect(first).toMatchObject({ id: older.id, status: 'open', quantity: 0.004 });
      expect(second).toEqual(open(newer, 0.003, 110));
      expect((first!.quantity * first!.entryPrice + second!.quantity * second!.entryPrice) / 0.007).toBeCloseTo(108, 6);
      expect(openSizes('STOP_MARKET')).toEqual([0.003, 0.004]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.003, 0.004]);
    });

    it('changes nothing when that price would not be positive', async () => {
      await openEntry('0.001', { entryPrice: '100' });
      await openEntry('0.005', { entryPrice: '110' });
      letTheExchangeHold({ positionAmt: '0.007', entryPrice: '70' });
      const rows = await readRows();
      const warn = vi.spyOn(logger, 'warn');

      await syncPositions();

      expect(await readRows()).toEqual(rows);
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ walletId, symbol: SYMBOL, side: 'LONG' }), expect.stringContaining('no valid entry price'));
    });

    it.each([
      ['a pending entry whose order filled', [] as Array<Record<string, unknown>>],
      ['the resting part of an entry order', [{ orderId: Number(PENDING_ORDER_ID), symbol: SYMBOL, status: 'PARTIALLY_FILLED', origQty: '0.004', executedQty: '0.002', price: ENTRY_PRICE, side: 'BUY', type: 'LIMIT' }]],
    ])('leaves the difference to %s, cycle after cycle', async (_owner, openOrders) => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003');
      await createTestOrder({ userId, walletId, orderId: PENDING_ORDER_ID, side: 'BUY', type: 'LIMIT', origQty: '0.004', executedQty: '0.002', status: 'NEW' });
      const pending = await createTestTradeExecution({ userId, walletId, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: '0.004', status: 'pending' });
      await getTestDatabase().update(tradeExecutions).set({ entryOrderId: PENDING_ORDER_ID }).where(eq(tradeExecutions.id, pending.id));
      vi.spyOn(api.apiClient, 'getAllOpenOrders').mockResolvedValue(openOrders as never);
      letTheExchangeHold({ positionAmt: '0.007' });

      await syncPositions();
      await syncPositions();

      expect((await readEntries()).filter(({ status }) => status === 'open')).toEqual([open(older, 0.002), open(newer, 0.003)]);
      expect(stream.scheduleProtectionResize).not.toHaveBeenCalled();
    });
  });

  it('places no stop or target for a changed entry that has none', async () => {
    const older = await openEntry('0.002', { isProtected: false });
    const newer = await openEntry('0.003', { isProtected: false });
    letTheExchangeHold({ positionAmt: '0.004' });

    await syncPositions();

    expect(await readEntries()).toEqual([open(older, 0.001), open(newer, 0.003)]);
    expect(stream.scheduleProtectionResize).not.toHaveBeenCalled();
    expect(openSizes('STOP_MARKET')).toEqual([]);
  });

  describe('with one entry open', () => {
    it.each([
      ['more', '0.005'],
      ['less', '0.001'],
    ])('still writes the size and the price of the whole position on it when the exchange holds %s', async (_difference, positionAmt) => {
      const entry = await openEntry('0.002');
      letTheExchangeHold({ positionAmt, entryPrice: '104' });

      await syncPositions();

      expect(await readEntries()).toEqual([open(entry, parseFloat(positionAmt), 104)]);
    });

    it.each([
      ['more', '0.005', true],
      ['less', '0.001', false],
    ])('gives its stop and target the size of the position when the exchange holds %s', async (_difference, positionAmt, sizeIncreased) => {
      const entry = await openEntry('0.002');
      letTheExchangeHold({ positionAmt });

      await syncPositions();

      expect(openSizes('STOP_MARKET')).toEqual([parseFloat(positionAmt)]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([parseFloat(positionAmt)]);
      expect(vi.mocked(stream.scheduleProtectionResize).mock.calls).toEqual([[entry.id, walletId, SYMBOL, { sizeIncreased }]]);
    });

    it.each([
      ['stop', { takeProfit: null, takeProfitAlgoId: null }, [0.005], []],
      ['target', { stopLoss: null, stopLossAlgoId: null }, [], [0.005]],
    ])('resizes the %s of an entry that has only that', async (_leg, columns, stops, targets) => {
      const entry = await openEntry('0.002');
      const removedAlgoId = 'stopLoss' in columns ? entry.stopLossAlgoId : entry.takeProfitAlgoId;
      await exchange.client.cancelAlgoOrder(removedAlgoId!);
      await getTestDatabase().update(tradeExecutions).set(columns).where(eq(tradeExecutions.id, entry.id));
      letTheExchangeHold({ positionAmt: '0.005' });

      await syncPositions();

      expect(openSizes('STOP_MARKET')).toEqual(stops);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual(targets);
    });

    it('places nothing for a resized entry without a stop and a target', async () => {
      const entry = await openEntry('0.002', { isProtected: false });
      letTheExchangeHold({ positionAmt: '0.005' });

      await syncPositions();

      expect(await readEntries()).toEqual([open(entry, 0.005)]);
      expect(stream.scheduleProtectionResize).not.toHaveBeenCalled();
    });

    it.each([
      ['entry price', { entryPrice: '104' }],
      ['leverage', { leverage: 1 }],
      ['liquidation price', { liquidationPrice: null }],
    ])('leaves the stop and the target alone when only the %s changed', async (_column, columns) => {
      const entry = await openEntry('0.002');
      await getTestDatabase().update(tradeExecutions).set(columns).where(eq(tradeExecutions.id, entry.id));
      letTheExchangeHold({ positionAmt: '0.002' });

      await syncPositions();

      const [row] = await readRows();
      expect([parseFloat(row!.entryPrice), row!.leverage, parseFloat(row!.liquidationPrice!)]).toEqual([100, 5, 41]);
      expect(stream.scheduleProtectionResize).not.toHaveBeenCalled();
      expect(exchange.openAlgoOrders('STOP_MARKET').map(({ algoId }) => algoId)).toEqual([entry.stopLossAlgoId]);
    });

    it('leaves a difference seconds old to the user stream, and still takes the leverage', async () => {
      const entry = await openEntry('0.002');
      await getTestDatabase().update(tradeExecutions).set({ leverage: 1 }).where(eq(tradeExecutions.id, entry.id));
      letTheExchangeHold({ positionAmt: '0.005', entryPrice: '104', changedAt: Date.now() - 2 * SECOND });

      await syncPositions();

      expect(await readEntries()).toEqual([open(entry, 0.002)]);
      expect((await readRows())[0]?.leverage).toBe(5);
    });
  });

  describe('with positions on both sides', () => {
    it('compares each side with its own position in hedge mode', async () => {
      const long = await openEntry('0.002', { entryPrice: '90' });
      const short = await openEntry('0.003', { side: 'SHORT', entryPrice: '110' });
      letTheExchangeHold(
        { positionAmt: '0.002', positionSide: 'LONG', entryPrice: '90' },
        { positionAmt: '-0.003', positionSide: 'SHORT', entryPrice: '110' },
      );

      await syncPositions();

      expect(await readEntries()).toEqual([open(long, 0.002, 90), open(short, 0.003, 110)]);
    });

    it('does not take a short position for an open long in one-way mode', async () => {
      const long = await openEntry('0.002');
      letTheExchangeHold({ positionAmt: '-0.003' });

      await syncPositions();

      const rows = await readRows();
      expect(rows.map(({ side, status, quantity }) => [side, status, parseFloat(quantity)])).toEqual([['LONG', 'closed', 0.002], ['SHORT', 'open', 0.003]]);
      expect(rows[0]?.id).toBe(long.id);
    });

    it('leaves a change of side seconds old to the user stream', async () => {
      const long = await openEntry('0.002');
      letTheExchangeHold({ positionAmt: '-0.003', changedAt: Date.now() - 2 * SECOND });

      await syncPositions();

      expect(await readEntries()).toEqual([open(long, 0.002)]);
    });
  });

  describe('when both sides of the symbol changed since the last sync', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('resizes the stop and the target of the long and of the short', async () => {
      vi.mocked(stream.scheduleProtectionResize).mockRestore();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await openEntry('0.005', { side: 'LONG' });
      await openEntry('0.001', { side: 'LONG' });
      await openEntry('0.007', { side: 'SHORT' });
      await openEntry('0.001', { side: 'SHORT' });
      letTheExchangeHold({ positionAmt: '0.004', positionSide: 'LONG' }, { positionAmt: '-0.005', positionSide: 'SHORT' });

      await syncPositions();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      await vi.waitFor(() => {
        expect(openSizes('STOP_MARKET')).toEqual([0.001, 0.001, 0.003, 0.004]);
        expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.001, 0.001, 0.003, 0.004]);
      });
    });
  });
});
