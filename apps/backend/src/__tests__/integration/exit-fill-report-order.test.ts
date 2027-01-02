import type { WebsocketClient } from 'binance';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, wallets, type NewOrder, type TradeExecution } from '../../db/schema';
import type { FuturesAccountUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const EXIT_PRICE = '110';
const GAIN_PER_UNIT = 10;
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const SHORT_STOP_PRICE = '125';
const SHORT_TARGET_PRICE = '90';
const FLIP_FILL = { filled: '0.005', averageEntry: EXIT_PRICE };
const FEE_OF_THE_CLOSED_PART = 0.00006;
const FEE_OF_THE_OPENED_PART = 0.00004;
const NEW_SHORT = { side: 'SHORT', quantity: 0.002, entryPrice: Number(EXIT_PRICE), entryFee: FEE_OF_THE_OPENED_PART };
const FEE = '0.0001';
const FIRST_FILL_TIME = 1_782_000_000_000;
const REDUCING_ORDER_ID = 912_345_670_003;
const TRIGGER_ORDER_ID = 4_000_000_123;
const FLAT_CLOSE_WAIT = { timeout: 8000, interval: 50 };
const REAL_RESIZE_WAIT = { timeout: 4500, interval: 50 };

const { emitNotification } = vi.hoisted(() => ({ emitNotification: vi.fn() }));

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

vi.mock('../../services/executions/stored-execution-broadcast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/executions/stored-execution-broadcast')>()),
  tellTheScreen: (_walletId: string, emit: (socket: unknown) => void) => emit({ emitNotification }),
}));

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
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { resizeProtection } from '../../services/user-stream/resize-protection';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import { handleTriggeredEntry } from '../../services/user-stream/handle-triggered-entry';

interface Fill {
  filled: string;
  total?: string;
  status?: 'FILLED' | 'PARTIALLY_FILLED';
  orderId?: number;
  clientId?: string;
  side?: 'BUY' | 'SELL';
  averageEntry?: string;
  triggeredBy?: number;
  at?: number;
  reportedAt?: number;
}

const fillReport = ({ filled, total = filled, status = 'FILLED', orderId = REDUCING_ORDER_ID, clientId = 'x-app', side = 'SELL', triggeredBy, at = FIRST_FILL_TIME }: Fill): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: at,
  T: at,
  o: {
    s: SYMBOL, c: clientId, S: side, o: 'MARKET', f: 'GTC', q: total, p: '0', ap: EXIT_PRICE, sp: '0', x: 'TRADE', X: status,
    i: orderId, l: filled, z: total, L: EXIT_PRICE, n: FEE, N: 'USDT', T: at, t: 1, rp: '0.01', ps: 'BOTH', ...(triggeredBy ? { si: triggeredBy } : {}),
  },
});

const accountReport = (positionAmt: string, { at = FIRST_FILL_TIME, reportedAt = at, averageEntry = ENTRY_PRICE }: Fill): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: reportedAt,
  T: reportedAt,
  a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: positionAmt, ep: averageEntry, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
});

type Reports = { account: () => Promise<void>; order: () => Promise<void> };

const deliveries = {
  'account report first': async ({ account, order }: Reports) => {
    await account();
    await order();
  },
  'order report first': async ({ account, order }: Reports) => {
    await order();
    await account();
  },
  'both at once, account report ahead': async ({ account, order }: Reports) => {
    await Promise.all([account(), order()]);
  },
  'both at once, order report ahead': async ({ account, order }: Reports) => {
    await Promise.all([order(), account()]);
  },
} satisfies Record<string, (reports: Reports) => Promise<void>>;

const DELIVERIES = Object.keys(deliveries) as Array<keyof typeof deliveries>;

const openSizes = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'): number[] =>
  exchange.openAlgoOrders(type).map((order) => parseFloat(String(order.quantity))).sort();

const profitOf = (quantity: number, fees: number): number => Number((GAIN_PER_UNIT * quantity - fees).toFixed(6));

describe('exit fill and account report of the same reduction', () => {
  let stream: BinanceFuturesUserStreamService;
  let walletId: string;
  let userId: string;
  let resizes: Array<Promise<unknown>>;

  const openEntry = async (quantity: string, options: { isProtected?: boolean; openedAt?: Date; side?: 'LONG' | 'SHORT' } = {}): Promise<TradeExecution> => {
    const { isProtected = true, openedAt = new Date(FIRST_FILL_TIME), side = 'LONG' } = options;
    const place = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string) =>
      api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity, reduceOnly: true });
    const protection = isProtected
      ? { stopLoss: STOP_PRICE, takeProfit: TARGET_PRICE, stopLossAlgoId: place('STOP_MARKET', STOP_PRICE), takeProfitAlgoId: place('TAKE_PROFIT_MARKET', TARGET_PRICE) }
      : {};
    const entry = await createTestTradeExecution({ userId, walletId, symbol: SYMBOL, side, entryPrice: ENTRY_PRICE, quantity, leverage: 1, ...protection });
    await getTestDatabase().update(tradeExecutions).set({ openedAt, entryFee: '0' }).where(eq(tradeExecutions.id, entry.id));
    return entry;
  };

  const readEntries = async () => {
    const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId)).orderBy(asc(tradeExecutions.openedAt));
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      quantity: parseFloat(row.quantity),
      partialProfit: Number(parseFloat(row.partialClosePnl ?? '0').toFixed(6)),
      profit: row.pnl === null ? null : Number(parseFloat(row.pnl).toFixed(6)),
    }));
  };

  const storeOrder = (values: Pick<NewOrder, 'type' | 'origQty'> & Partial<NewOrder>) =>
    getTestDatabase().insert(orders).values({
      orderId: String(REDUCING_ORDER_ID), userId, walletId, symbol: SYMBOL, side: 'SELL', price: '0', executedQty: '0', status: 'NEW', marketType: 'FUTURES', ...values,
    });

  const leaveWaitingEntry = async (quantity: string, orderId = String(REDUCING_ORDER_ID)): Promise<string> => {
    await storeOrder({ type: 'LIMIT', origQty: quantity, price: EXIT_PRICE, orderId });
    const entry = await createTestTradeExecution({
      userId, walletId, symbol: SYMBOL, side: 'SHORT', status: 'pending', entryPrice: EXIT_PRICE, quantity, stopLoss: SHORT_STOP_PRICE, takeProfit: SHORT_TARGET_PRICE,
    });
    await getTestDatabase().update(tradeExecutions).set({ entryOrderId: orderId, entryOrderType: 'LIMIT' }).where(eq(tradeExecutions.id, entry.id));
    return entry.id;
  };

  const readOpenTrades = async () => {
    const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));
    return rows.filter(({ status }) => status === 'open').map((row) => ({
      side: row.side,
      quantity: parseFloat(row.quantity),
      entryPrice: parseFloat(row.entryPrice),
      entryFee: Number(parseFloat(row.entryFee ?? '0').toFixed(6)),
      stopLoss: row.stopLoss === null ? null : parseFloat(row.stopLoss),
      takeProfit: row.takeProfit === null ? null : parseFloat(row.takeProfit),
    }));
  };

  const ordersOnTheSide = (side: 'BUY' | 'SELL') =>
    [...exchange.openAlgoOrders('STOP_MARKET'), ...exchange.openAlgoOrders('TAKE_PROFIT_MARKET')]
      .filter((order) => order.side === side)
      .map((order) => ({ type: order.type, quantity: parseFloat(String(order.quantity)), triggerPrice: parseFloat(String(order.triggerPrice)) }));

  const readBalance = async (): Promise<number> => {
    const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
    return parseFloat(wallet?.currentBalance ?? '0');
  };

  const reports = (positionAmt: string, fill: Fill): Reports => {
    api.leaveOnExchange(positionAmt, fill.averageEntry);
    return {
      account: () => handleAccountUpdate(stream, walletId, accountReport(positionAmt, fill)),
      order: () => handleOrderUpdate(stream, walletId, fillReport(fill)),
    };
  };

  const settle = async (): Promise<void> => {
    await Promise.all(resizes);
    await Promise.all(vi.mocked(stream.closeResidualPosition).mock.results.map((result) => result.value as Promise<void>));
    await Promise.all(vi.mocked(stream.cancelPendingEntryOrders).mock.results.map((result) => result.value as Promise<void>));
  };

  const syncPositions = async (): Promise<void> => {
    const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
    if (!wallet) throw new Error('Wallet not found');
    await positionSyncService.syncWallet(wallet);
  };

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
    emitNotification.mockClear();
    resizes = [];
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'closeResidualPosition');
    vi.spyOn(stream, 'cancelPendingEntryOrders');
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
    try {
      await settle();
      expect(api.marketOrdersReceived()).toEqual([]);
    } finally {
      stream.shutdown();
      vi.restoreAllMocks();
    }
  });

  describe.each(DELIVERIES)('%s', (delivery) => {
    const deliver = async (pair: Reports): Promise<void> => {
      await deliveries[delivery](pair);
      await settle();
    };

    it.each([
      ['the app', 'x-app', 0],
      ['Binance itself', 'web_reduction', 1],
    ])('keeps the rest open and protected after a market reduction made on %s, and position sync changes nothing', async (_place, clientId, reportDelay) => {
      const entry = await openEntry('0.003');

      await deliver(reports('0.002', { filled: '0.001', clientId, reportedAt: FIRST_FILL_TIME + reportDelay }));

      const rest = { id: entry.id, status: 'open', quantity: 0.002, partialProfit: profitOf(0.001, 0.0001), profit: null };
      expect(await readEntries()).toEqual([rest]);
      expect(openSizes('STOP_MARKET')).toEqual([0.002]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.002]);

      await syncPositions();

      expect(await readEntries()).toEqual([rest]);
    });

    it('keeps the rest open and books the whole order once when it fills in two parts', async () => {
      const entry = await openEntry('0.006');
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.001', realizedPnl: '0.01', commission: FEE });
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.002', realizedPnl: '0.02', commission: FEE });

      await deliver(reports('0.005', { filled: '0.001', status: 'PARTIALLY_FILLED' }));
      await deliver(reports('0.003', { filled: '0.002', total: '0.003', at: FIRST_FILL_TIME + 1 }));

      expect(await readEntries()).toEqual([
        { id: entry.id, status: 'open', quantity: 0.003, partialProfit: profitOf(0.003, 0.0002), profit: null },
      ]);
      expect(openSizes('STOP_MARKET')).toEqual([0.003]);
    });

    it('closes the trade at its whole size when the closing order fills in two parts', async () => {
      const entry = await openEntry('0.003');
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.002', realizedPnl: '0.02', commission: FEE });
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.001', realizedPnl: '0.01', commission: FEE });

      await deliver(reports('0.001', { filled: '0.002', status: 'PARTIALLY_FILLED' }));
      await deliver(reports('0', { filled: '0.001', total: '0.003', at: FIRST_FILL_TIME + 1 }));

      expect(await readEntries()).toEqual([
        { id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, 0.0002) },
      ]);
    });

    it('closes the trade and cancels its stop and target when nothing is left', async () => {
      const entry = await openEntry('0.003');

      await deliver(reports('0', { filled: '0.003' }));

      expect(await readEntries()).toEqual([
        { id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, 0.0001) },
      ]);
      await vi.waitFor(() => expect([...openSizes('STOP_MARKET'), ...openSizes('TAKE_PROFIT_MARKET')]).toEqual([]));
    });

    it('closes the long at its own size and opens the short with the excess on a flip, and position sync changes nothing', async () => {
      const entry = await openEntry('0.003');

      await deliver(reports('-0.002', FLIP_FILL));

      const closedLong = { id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, FEE_OF_THE_CLOSED_PART) };
      const newShort = { ...NEW_SHORT, stopLoss: null, takeProfit: null };
      expect(await readEntries()).toContainEqual(closedLong);
      expect(await readOpenTrades()).toEqual([newShort]);
      await vi.waitFor(() => expect([...ordersOnTheSide('SELL'), ...ordersOnTheSide('BUY')]).toEqual([]));

      expect(emitNotification.mock.calls).toEqual([[walletId, {
        type: 'info',
        title: 'Position reversed',
        message: 'BTCUSDT: the position is now SHORT. The stop loss and take profit of the previous position were cancelled.',
        translation: { key: 'positionReversed', params: { symbol: SYMBOL, side: 'SHORT' } },
      }]]);

      await syncPositions();

      expect(await readEntries()).toHaveLength(2);
      expect(await readOpenTrades()).toEqual([newShort]);
    });

    it('closes the short and opens the long when a purchase is bigger than the short', async () => {
      await openEntry('0.003', { side: 'SHORT', isProtected: false });

      await deliver(reports('0.002', { ...FLIP_FILL, side: 'BUY' }));

      expect(await readOpenTrades()).toMatchObject([{ side: 'LONG', quantity: 0.002, entryPrice: Number(EXIT_PRICE) }]);
      expect(emitNotification).not.toHaveBeenCalled();
      expect(await readEntries()).toHaveLength(2);
    });

    it('closes every entry of the side and opens one short when the sale is bigger than all of them', async () => {
      await openEntry('0.001');
      await openEntry('0.002', { openedAt: new Date(FIRST_FILL_TIME + 1000) });

      await deliver(reports('-0.002', FLIP_FILL));

      expect((await readEntries()).map(({ status }) => status).sort()).toEqual(['closed', 'closed', 'open']);
      expect(await readOpenTrades()).toMatchObject([{ side: 'SHORT', quantity: 0.002 }]);
    });

    it('books the reduction when a waiting sale fills against a long opened after it', async () => {
      const entry = await openEntry('0.003');
      await leaveWaitingEntry('0.001');

      await deliver(reports('0.002', { filled: '0.001' }));

      expect(await readEntries()).toEqual([{ id: entry.id, status: 'open', quantity: 0.002, partialProfit: profitOf(0.001, 0.0001), profit: null }]);
      expect(openSizes('STOP_MARKET')).toEqual([0.002]);
      expect(ordersOnTheSide('BUY')).toEqual([]);
    });

    it('opens the short with the stop and the target of the waiting sale that flipped the long', async () => {
      await openEntry('0.003');
      await leaveWaitingEntry('0.005');

      await deliver(reports('-0.002', FLIP_FILL));

      expect(await readEntries()).toHaveLength(2);
      expect(await readOpenTrades()).toEqual([{ ...NEW_SHORT, stopLoss: Number(SHORT_STOP_PRICE), takeProfit: Number(SHORT_TARGET_PRICE) }]);
      expect(ordersOnTheSide('BUY')).toEqual([
        { type: 'STOP_MARKET', quantity: 0.002, triggerPrice: Number(SHORT_STOP_PRICE) },
        { type: 'TAKE_PROFIT_MARKET', quantity: 0.002, triggerPrice: Number(SHORT_TARGET_PRICE) },
      ]);
    });

    it('opens the short once, at its final size, when the sale that flips the long fills in two parts', async () => {
      const entry = await openEntry('0.003');
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.004', realizedPnl: '0.03', commission: FEE });
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.001', realizedPnl: '0', commission: FEE });

      await deliver(reports('-0.001', { ...FLIP_FILL, filled: '0.004', status: 'PARTIALLY_FILLED' }));
      await deliver(reports('-0.002', { ...FLIP_FILL, filled: '0.001', total: '0.005', at: FIRST_FILL_TIME + 1 }));

      expect(await readEntries()).toHaveLength(2);
      expect(await readEntries()).toContainEqual({ id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, 0.00012) });
      expect(await readOpenTrades()).toMatchObject([{ side: 'SHORT', quantity: 0.002, entryFee: 0.00008 }]);
    });

    it('opens the short with the excess and the levels of a trigger order that flipped the long', async () => {
      await openEntry('0.003');
      const algoId = String(TRIGGER_ORDER_ID);
      const pendingExecutionId = await leaveWaitingEntry('0.005', algoId);

      await handleTriggeredEntry({ ctx: stream, walletId, symbol: SYMBOL, algoId, pendingExecutionId });
      await deliver(reports('-0.002', { ...FLIP_FILL, triggeredBy: TRIGGER_ORDER_ID }));

      expect(await readEntries()).toHaveLength(2);
      expect(await readOpenTrades()).toMatchObject([{ side: 'SHORT', quantity: 0.002, stopLoss: Number(SHORT_STOP_PRICE), takeProfit: Number(SHORT_TARGET_PRICE) }]);
    });

    it('opens the short with the stop asked in the order that had no waiting entry', async () => {
      await openEntry('0.003');
      await storeOrder({ type: 'MARKET', origQty: '0.005', stopLossIntent: SHORT_STOP_PRICE });

      await deliver(reports('-0.002', FLIP_FILL));

      expect(await readOpenTrades()).toEqual([{ ...NEW_SHORT, stopLoss: Number(SHORT_STOP_PRICE), takeProfit: null }]);
      expect(ordersOnTheSide('BUY')).toEqual([{ type: 'STOP_MARKET', quantity: 0.002, triggerPrice: Number(SHORT_STOP_PRICE) }]);
    });

    it('keeps the rest of an entry without a stop open, and places nothing for it', async () => {
      const entry = await openEntry('0.003', { isProtected: false });

      await deliver(reports('0.002', { filled: '0.001' }));

      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.002 }]);
      expect([...openSizes('STOP_MARKET'), ...openSizes('TAKE_PROFIT_MARKET')]).toEqual([]);
      expect(emitNotification).not.toHaveBeenCalled();
    });

    it('closes only the entry whose stop filled when the side has two', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003', { openedAt: new Date(FIRST_FILL_TIME + 1000) });

      await deliver(reports('0.002', { filled: '0.003', orderId: Number(newer.stopLossAlgoId) }));

      expect(await readEntries()).toMatchObject([
        { id: older.id, status: 'open', quantity: 0.002, partialProfit: 0 },
        { id: newer.id, status: 'closed', quantity: 0.003, profit: profitOf(0.003, 0.0001) },
      ]);
      await vi.waitFor(() => expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.002]));
    });

    it('keeps the rest open after two reductions in a row', async () => {
      const entry = await openEntry('0.004');

      await deliver(reports('0.003', { filled: '0.001' }));
      await deliver(reports('0.001', { filled: '0.002', orderId: REDUCING_ORDER_ID + 1, at: FIRST_FILL_TIME + 1000 }));

      expect(await readEntries()).toEqual([
        { id: entry.id, status: 'open', quantity: 0.001, partialProfit: profitOf(0.003, 0.0002), profit: null },
      ]);
      expect(openSizes('STOP_MARKET')).toEqual([0.001]);
    });

    it('keeps both entries open when a reduction is smaller than the oldest', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.003', { openedAt: new Date(FIRST_FILL_TIME + 1000) });

      await deliver(reports('0.004', { filled: '0.001' }));

      expect(await readEntries()).toMatchObject([
        { id: older.id, status: 'open', quantity: 0.001 },
        { id: newer.id, status: 'open', quantity: 0.003, partialProfit: 0 },
      ]);
      expect(openSizes('STOP_MARKET')).toEqual([0.001, 0.003]);
    });

    it('takes a reduction made on Binance bigger than the oldest entry from the next one', async () => {
      const older = await openEntry('0.002');
      const newer = await openEntry('0.004', { openedAt: new Date(FIRST_FILL_TIME + 1000) });

      await deliver(reports('0.003', { filled: '0.003', clientId: 'web_reduction' }));

      const entries = await readEntries();
      expect(entries).toMatchObject([
        { id: older.id, status: 'closed', quantity: 0.002 },
        { id: newer.id, status: 'open', quantity: 0.003 },
      ]);
      expect((entries[0]?.profit ?? 0) + (entries[1]?.partialProfit ?? 0)).toBeCloseTo(profitOf(0.003, 0.0001), 5);
      await vi.waitFor(() => expect(openSizes('STOP_MARKET')).toEqual([0.003]));
    });
  });

  describe.each([
    ['stop', (entry: TradeExecution) => Number(entry.stopLossAlgoId)],
    ['target', (entry: TradeExecution) => Number(entry.takeProfitAlgoId)],
  ])('%s that fills in two parts', (_name, orderOf) => {
    const firstPartOnly: Record<string, (pair: Reports) => Promise<void>> = {
      'before the fill': deliveries['account report first'],
      'after the fill': deliveries['order report first'],
      missing: ({ order }) => order(),
    };

    const refuseEveryPositionRead = () =>
      vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValue(new Error('Exchange did not answer'));

    const expectProtectionUntouched = () => {
      expect(openSizes('STOP_MARKET')).toEqual([0.003]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.003]);
    };

    describe.each(Object.keys(firstPartOnly))('account report %s', (arrival) => {
      const deliverFirstPart = async (entry: TradeExecution): Promise<void> => {
        await firstPartOnly[arrival]?.(reports('0.001', { filled: '0.002', status: 'PARTIALLY_FILLED', orderId: orderOf(entry) }));
        await settle();
      };

      it.each([
        ['answers', false],
        ['does not answer', true],
      ])('keeps the entry open after the first part when the exchange %s', async (_answer, isReadRefused) => {
        const entry = await openEntry('0.003');
        if (isReadRefused) refuseEveryPositionRead();

        await deliverFirstPart(entry);

        expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', profit: null }]);
        expectProtectionUntouched();
      });

      it('closes the entry once at its whole size after the last part', async () => {
        const entry = await openEntry('0.003');
        api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.002', realizedPnl: '0.02', commission: FEE });
        api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.001', realizedPnl: '0.01', commission: FEE });

        await deliverFirstPart(entry);
        await firstPartOnly[arrival]?.(reports('0', { filled: '0.001', total: '0.003', orderId: orderOf(entry), at: FIRST_FILL_TIME + 1 }));
        await settle();

        expect(await readEntries()).toEqual([
          { id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, 0.0002) },
        ]);
      });
    });

    it('cancels nothing after the last part when neither the report nor the exchange tells the size left', async () => {
      const entry = await openEntry('0.003');
      refuseEveryPositionRead();

      await reports('0.001', { filled: '0.002', status: 'PARTIALLY_FILLED', orderId: orderOf(entry) }).order();
      await reports('0', { filled: '0.001', total: '0.003', orderId: orderOf(entry), at: FIRST_FILL_TIME + 1 }).order();
      await settle();

      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.003, profit: null }]);
      expectProtectionUntouched();
    });

    it('keeps the rest open when the order was smaller than the entry', async () => {
      const entry = await openEntry('0.003');

      await reports('0.001', { filled: '0.002', orderId: orderOf(entry) }).order();
      await settle();

      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.001 }]);
    });
  });

  it('resizes the stop and the target through the real wait', async () => {
    vi.mocked(stream.scheduleProtectionResize).mockRestore();
    await openEntry('0.003');

    await deliveries['account report first'](reports('0.002', { filled: '0.001' }));

    await vi.waitFor(() => {
      expect(openSizes('STOP_MARKET')).toEqual([0.002]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.002]);
    }, REAL_RESIZE_WAIT);
  });

  it('takes the report of its own fill when the previous one carries the same transaction time', async () => {
    const entry = await openEntry('0.006');
    api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.002', realizedPnl: '0.02', commission: FEE });
    const secondFillTime = FIRST_FILL_TIME + 1;
    const firstPart = reports('0.005', { filled: '0.001', status: 'PARTIALLY_FILLED', reportedAt: secondFillTime });
    const secondPart = reports('0.004', { filled: '0.001', total: '0.002', at: secondFillTime, reportedAt: secondFillTime + 1 });

    await firstPart.account();
    await firstPart.order();
    api.leaveOnExchange('0.005');
    await Promise.all([secondPart.order(), secondPart.account()]);
    await settle();

    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.004 }]);
  });

  it('keeps the entry open when its stored size already carries the fill and no report is remembered', async () => {
    const entry = await openEntry('0.002');
    api.leaveOnExchange('0.002');

    await handleOrderUpdate(stream, walletId, fillReport({ filled: '0.001' }));
    await settle();

    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.002 }]);
    expect(openSizes('STOP_MARKET')).toEqual([0.002]);
  });

  it('counts the fee of each exit once when the trade closes after a reduction', async () => {
    const entry = await openEntry('0.003');

    await deliveries['account report first'](reports('0.002', { filled: '0.001' }));
    await settle();
    await deliveries['account report first'](reports('0', { filled: '0.002', orderId: REDUCING_ORDER_ID + 1, at: FIRST_FILL_TIME + 1000 }));
    await settle();

    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'closed', profit: profitOf(0.003, 0.0002) }]);
  });

  it('keeps the trade open after its own stop when a position as large is on the exchange and no report tells whose it is', async () => {
    const entry = await openEntry('0.003');
    api.leaveOnExchange('0.003');

    await handleOrderUpdate(stream, walletId, fillReport({ filled: '0.003', orderId: Number(entry.stopLossAlgoId) }));
    await settle();

    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.003 }]);
    expect(openSizes('STOP_MARKET')).toEqual([0.003]);
  });

  describe.each([
    ['by its own stop', (entry: TradeExecution) => Number(entry.stopLossAlgoId)],
    ['by hand', () => REDUCING_ORDER_ID],
  ])('full close %s while the exchange still shows the old size', (_origin, orderOf) => {
    const closeInFull = (entry: TradeExecution): Promise<void> => {
      api.leaveOnExchange('0.003');
      return handleOrderUpdate(stream, walletId, fillReport({ filled: '0.003', orderId: orderOf(entry) }));
    };

    const readsOfThePosition = () => {
      const read = api.apiClient.getPositionsV3.bind(api.apiClient);
      return vi.spyOn(api.apiClient, 'getPositionsV3').mockImplementation((params) => read(params));
    };

    const expectNothingTouched = async (entry: TradeExecution): Promise<void> => {
      expect(await readEntries()).toEqual([{ id: entry.id, status: 'open', quantity: 0.003, partialProfit: 0, profit: null }]);
      expect(resizes).toEqual([]);
      expect(openSizes('STOP_MARKET')).toEqual([0.003]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.003]);
    };

    const expectClosedOnce = async (entry: TradeExecution): Promise<void> => {
      expect(await readEntries()).toEqual([{ id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, 0.0001) }]);
      expect(resizes).toEqual([]);
    };

    it('closes the trade as soon as the late account report arrives, and touches nothing before', async () => {
      const entry = await openEntry('0.003');
      const reads = readsOfThePosition();
      const handled = closeInFull(entry);
      await vi.waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(1), REAL_RESIZE_WAIT);
      await expectNothingTouched(entry);

      await handleAccountUpdate(stream, walletId, accountReport('0', { filled: '0', at: FIRST_FILL_TIME + 1 }));
      await handled;
      await settle();

      await expectClosedOnce(entry);
    });

    it('closes the trade when a new read shows it gone, without any account report', async () => {
      const entry = await openEntry('0.003');
      const reads = readsOfThePosition();
      const handled = closeInFull(entry);
      await vi.waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(5), REAL_RESIZE_WAIT);
      await expectNothingTouched(entry);

      api.leaveOnExchange('0');
      await handled;
      await settle();

      await expectClosedOnce(entry);
    });

    it('closes the trade on the 10-second check with a new read, when every earlier read was old', async () => {
      const entry = await openEntry('0.003');
      await closeInFull(entry);
      await settle();
      await expectNothingTouched(entry);

      api.leaveOnExchange('0');
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.003', realizedPnl: '0.03', commission: FEE });
      await stream.verifyAlgoFillProcessed({ walletId, executionId: entry.id, symbol: SYMBOL, side: 'LONG', openedAt: FIRST_FILL_TIME, exitReason: 'STOP_LOSS' });

      await expectClosedOnce(entry);
    });

    it('puts a used stop back only when the 10-second check still finds the position', async () => {
      const entry = await openEntry('0.003');
      await exchange.client.cancelAlgoOrder(entry.stopLossAlgoId ?? '');
      await closeInFull(entry);
      await settle();
      expect(resizes).toEqual([]);
      expect(openSizes('STOP_MARKET')).toEqual([]);

      await stream.verifyAlgoFillProcessed({ walletId, executionId: entry.id, symbol: SYMBOL, side: 'LONG', openedAt: FIRST_FILL_TIME, exitReason: 'STOP_LOSS' });
      await settle();

      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.003, partialProfit: 0 }]);
      expect(openSizes('STOP_MARKET')).toEqual([0.003]);
      expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.003]);
    });

    it('is closed once, with the exit of the exchange, when the flat report comes only after the reads ended', async () => {
      const entry = await openEntry('0.003');
      await closeInFull(entry);
      await expectNothingTouched(entry);

      api.leaveOnExchange('0');
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.003', realizedPnl: '0.03', commission: FEE });
      const balance = await readBalance();
      await handleAccountUpdate(stream, walletId, accountReport('0', { filled: '0', at: FIRST_FILL_TIME + 7000 }));
      await handleAccountUpdate(stream, walletId, accountReport('0', { filled: '0', at: FIRST_FILL_TIME + 7001 }));
      await vi.waitFor(async () => expect(await readEntries()).toMatchObject([{ status: 'closed' }]), FLAT_CLOSE_WAIT);

      await expectClosedOnce(entry);
      const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, entry.id));
      expect(parseFloat(row?.exitPrice ?? '0')).toBe(parseFloat(EXIT_PRICE));
      expect(await readBalance()).toBe(balance);
      await vi.waitFor(() => expect([...openSizes('STOP_MARKET'), ...openSizes('TAKE_PROFIT_MARKET')]).toEqual([]));
    });

    it('is closed by the next position sync when the reads stay old and no report ever arrives', async () => {
      const entry = await openEntry('0.003');
      await closeInFull(entry);
      await settle();
      await expectNothingTouched(entry);

      api.leaveOnExchange('0');
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.003', realizedPnl: '0.03', commission: FEE });
      await syncPositions();

      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'closed' }]);
    });
  });

  it('sells nothing of a position opened by hand right after the exit', async () => {
    const entry = await openEntry('0.003');
    const { account, order } = reports('0', { filled: '0.001' });
    api.leaveOnExchange('0.002');

    await Promise.all([account(), order()]);
    await settle();

    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'closed' }]);
  });

  it('leaves the entry open with its stop and target when the size left cannot be known', async () => {
    const entry = await openEntry('0.003');
    vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValue(new Error('Exchange did not answer'));

    await handleOrderUpdate(stream, walletId, fillReport({ filled: '0.001' }));
    await settle();

    expect(await readEntries()).toEqual([{ id: entry.id, status: 'open', quantity: 0.003, partialProfit: 0, profit: null }]);
    expect(openSizes('STOP_MARKET')).toEqual([0.003]);
    expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([0.003]);
  });

  it('uses the account report that arrives while the exchange does not answer', async () => {
    const entry = await openEntry('0.003');
    vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValueOnce(new Error('Exchange did not answer'));

    await deliveries['both at once, order report ahead'](reports('0.002', { filled: '0.001' }));
    await settle();

    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.002 }]);
  });
});
