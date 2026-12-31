import type { PositionSide } from '@marketmind/types';
import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution, type User, type Wallet } from '../../db/schema';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi, type OrderIssuer } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '50000';
const SIZE = '0.03';
const PART = '0.01';
const REST = '0.02';
const LARGER_SIZE = '0.04';
const EVENT_TIME = 1_782_000_000_000;
const FILLED_ORDER_ID = 912_345_670_003;
const DISTANCE_BEYOND_THE_LEVEL = 100;

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

const { socket, submitExitOrder } = vi.hoisted(() => ({
  socket: {
    emitNotification: vi.fn(), emitOrderCancelled: vi.fn(), emitOrderUpdate: vi.fn(), emitPositionClosed: vi.fn(),
    emitPositionUpdate: vi.fn(), emitRiskAlert: vi.fn(), emitTradeNotification: vi.fn(), emitWalletUpdate: vi.fn(),
  },
  submitExitOrder: vi.fn(),
}));

vi.mock('../../services/websocket', () => ({ getWebSocketService: () => socket }));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => ({ ...exchange.client, submitOrder: submitExitOrder }),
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
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
  }),
}));

import { binanceFuturesUserStreamService as stream } from '../../services/binance/binance-futures-user-stream';
import { binancePriceStreamService, type PriceUpdate } from '../../services/binance/binance-price-stream';
import { logger } from '../../logging/logger';
import { OrderSyncService } from '../../services/order-sync/order-sync';
import { positionMonitorService } from '../../services/position-monitor';
import { runStartupAudit } from '../../services/startup-audit';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

type Field = 'stopLoss' | 'takeProfit';

const LEGS = {
  stopLoss: { type: 'STOP_MARKET', algoColumn: 'stopLossAlgoId' },
  takeProfit: { type: 'TAKE_PROFIT_MARKET', algoColumn: 'takeProfitAlgoId' },
} as const;

const PRICES = {
  LONG: { stopLoss: '48151.3', takeProfit: '53490.8' },
  SHORT: { stopLoss: '52151.3', takeProfit: '46490.8' },
} as const;

const OLD_PRICES = { stopLoss: '47000', takeProfit: '55000' } as const;

const CLOSING_SIDE = { LONG: 'SELL', SHORT: 'BUY' } as const;

const EMPTY = { algoId: null, price: null };

const priceStream = binancePriceStreamService as unknown as {
  lastPositionCheck: Map<string, number>;
  processPriceUpdate: (update: PriceUpdate) => Promise<void>;
};

const oppositeOf = (field: Field): Field => (field === 'stopLoss' ? 'takeProfit' : 'stopLoss');

const amountHeld = (side: PositionSide, size: string): string => (side === 'LONG' ? size : `-${size}`);

const priceBeyond = (side: PositionSide, field: Field): number => {
  const goesUp = (side === 'LONG') === (field === 'takeProfit');
  return parseFloat(PRICES[side][field]) + (goesUp ? DISTANCE_BEYOND_THE_LEVEL : -DISTANCE_BEYOND_THE_LEVEL);
};

const syncOrders = async (): Promise<void> => {
  const [result] = await new OrderSyncService().runOnce({ autoCancelOrphans: true, autoFixMismatches: true });
  expect(result?.errors).toEqual([]);
};

const audit = async (check: 'positions' | 'protection'): Promise<void> => {
  const [summary] = await runStartupAudit({ checks: [check] });
  expect(summary?.errors).toEqual([]);
};

interface PlacedOrder {
  side?: PositionSide;
  price?: string;
  quantity?: string;
  issuedBy?: OrderIssuer;
  closePosition?: boolean;
}

const placeOrder = (field: Field, { side = 'LONG', price = PRICES[side][field], quantity = SIZE, issuedBy = 'app', closePosition = false }: PlacedOrder = {}): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side: CLOSING_SIDE[side], type: LEGS[field].type, triggerPrice: price, quantity, reduceOnly: !closePosition, closePosition }, issuedBy);

const openOrdersOf = (field: Field) =>
  exchange.openAlgoOrders(LEGS[field].type).map(({ algoId, quantity, triggerPrice }) => ({ algoId, quantity, price: parseFloat(triggerPrice ?? '0') }));

const onlyTrade = async (): Promise<TradeExecution> => {
  const [trade, ...others] = await getTestDatabase().select().from(tradeExecutions);
  if (!trade || others.length > 0) throw new Error('Expected one trade');
  return trade;
};

const legOf = async (field: Field) => {
  const trade = await onlyTrade();
  return { algoId: trade[LEGS[field].algoColumn], price: trade[field] === null ? null : parseFloat(trade[field]) };
};

describe('a stop or target placed by hand for less than the trade', () => {
  let user: User;
  let wallet: Wallet;
  let resizesWaiting: Array<() => Promise<unknown>>;

  const runResizes = async (): Promise<void> => {
    for (const resize of resizesWaiting.splice(0)) await resize();
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.reset();
    api.reset();
    api.leaveOnExchange(SIZE);
    binancePriceStreamService.invalidateExecutionCache();
    submitExitOrder.mockRejectedValue(new Error('the test exchange sells nothing'));
    resizesWaiting = [];
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId, walletId, symbol) => {
      resizesWaiting.push(() => executeDebouncedSlTpUpdate(stream, executionId, walletId, symbol));
    });
    ({ user } = await createAuthenticatedUser());
    wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
  });

  afterEach(() => {
    stream.shutdown();
    stream.connections.clear();
    vi.restoreAllMocks();
  });

  const openTrade = (values: Partial<Parameters<typeof createTestTradeExecution>[0]> = {}): Promise<TradeExecution> =>
    createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: SIZE, leverage: 1, ...values });

  const openTradeWithout = (field: Field, side: PositionSide = 'LONG'): Promise<TradeExecution> => {
    const linked = oppositeOf(field);
    return openTrade({ side, [linked]: PRICES[side][linked], [LEGS[linked].algoColumn]: placeOrder(linked, { side }) });
  };

  const openTradeWhoseOrderVanished = async (field: Field): Promise<void> => {
    const algoId = placeOrder(field, { price: OLD_PRICES[field] });
    await openTrade({ [field]: OLD_PRICES[field], [LEGS[field].algoColumn]: algoId });
    await api.endAlgoOrderUnfilled(algoId, 'CANCELED');
  };

  const openTradeWithAPriceButNoOrder = (field: Field): Promise<TradeExecution> => openTrade({ [field]: PRICES.LONG[field] });

  const PATHS: Array<{ path: string; prepare: (field: Field) => Promise<unknown>; run: () => Promise<void>; leavesThePrice?: boolean }> = [
    { path: 'order sync, empty leg', prepare: (field) => openTradeWithout(field), run: syncOrders },
    { path: 'order sync, leg whose order vanished', prepare: openTradeWhoseOrderVanished, run: syncOrders },
    { path: 'order sync, leg with the same price and no order', prepare: openTradeWithAPriceButNoOrder, run: syncOrders, leavesThePrice: true },
    { path: 'audit, empty leg', prepare: (field) => openTradeWithout(field), run: () => audit('protection') },
    { path: 'audit, leg with the same price and no order', prepare: openTradeWithAPriceButNoOrder, run: () => audit('protection'), leavesThePrice: true },
    { path: 'audit, position without a trade', prepare: async () => undefined, run: () => audit('positions') },
  ];

  describe.each(PATHS)('$path', ({ prepare, run, leavesThePrice = false }) => {
    describe.each<Field>(['takeProfit', 'stopLoss'])('%s', (field) => {
      it('is left on the exchange as it is, and neither its id nor its price reaches the trade', async () => {
        await prepare(field);
        const price = parseFloat(PRICES.LONG[field]);
        const algoId = placeOrder(field, { quantity: PART, issuedBy: 'hand' });

        await run();

        expect(await legOf(field)).toEqual(leavesThePrice ? { algoId: null, price } : EMPTY);
        expect(openOrdersOf(field)).toEqual([{ algoId, quantity: PART, price }]);
        expect(api.cancelRequestsReceived()).toEqual([]);
        expect(resizesWaiting).toEqual([]);
      });

      it.each<{ order: string; placed: PlacedOrder }>([
        { order: 'of the size of the trade placed by hand', placed: { issuedBy: 'hand' } },
        { order: 'larger than the trade placed by hand', placed: { issuedBy: 'hand', quantity: LARGER_SIZE } },
        { order: 'that closes the whole position placed by hand', placed: { issuedBy: 'hand', quantity: '0', closePosition: true } },
        { order: 'smaller than the trade placed by the app', placed: { issuedBy: 'app', quantity: PART } },
      ])('an order $order is linked', async ({ placed }) => {
        await prepare(field);
        const algoId = placeOrder(field, placed);

        await run();
        await runResizes();

        const [order, ...others] = openOrdersOf(field);
        expect(others).toEqual([]);
        expect((await legOf(field)).algoId).toBe(order?.algoId);
        if (placed.issuedBy === 'hand') expect(order?.algoId).toBe(algoId);
      });

      it('does not keep an order of the whole size from being linked', async () => {
        await prepare(field);
        placeOrder(field, { quantity: PART, issuedBy: 'hand' });
        const whole = placeOrder(field, { issuedBy: 'hand' });

        await run();

        expect((await legOf(field)).algoId).toBe(whole);
        expect(openOrdersOf(field)).toHaveLength(2);
      });
    });
  });

  it('is written to the log once, however many times the orders are synced', async () => {
    await openTradeWithout('takeProfit');
    const algoId = placeOrder('takeProfit', { quantity: PART, issuedBy: 'hand' });
    const warn = vi.spyOn(logger, 'warn');

    await syncOrders();
    await syncOrders();

    const linesOfTheOrder = warn.mock.calls.filter(([details, message]) =>
      (details as { algoId?: string }).algoId === algoId && String(message).includes('Open order not linked'));
    expect(linesOfTheOrder).toHaveLength(1);
  });

  it('is not linked when an add makes the trade larger than the order while the order is being confirmed', async () => {
    const trade = await openTradeWithout('takeProfit');
    placeOrder('takeProfit', { issuedBy: 'hand' });
    const read = api.apiClient.getOpenAlgoOrders.bind(api.apiClient);
    vi.spyOn(api.apiClient, 'getOpenAlgoOrders')
      .mockImplementationOnce(read)
      .mockImplementationOnce(async (params) => {
        await getTestDatabase().update(tradeExecutions).set({ quantity: LARGER_SIZE }).where(eq(tradeExecutions.id, trade.id));
        return read(params);
      });

    await syncOrders();

    expect(await legOf('takeProfit')).toEqual(EMPTY);
  });

  describe.each<PositionSide>(['LONG', 'SHORT'])('filled on a %s trade', (side) => {
    const triggerReport = (field: Field, algoId: string): FuturesAlgoOrderUpdate => ({
      e: 'ALGO_UPDATE',
      E: EVENT_TIME,
      T: EVENT_TIME,
      o: {
        aid: Number(algoId), caid: 'web_by_hand', at: 'CONDITIONAL', s: SYMBOL, S: CLOSING_SIDE[side], o: LEGS[field].type, ps: 'BOTH', f: 'GTC', q: PART, X: 'TRIGGERED',
        ai: String(FILLED_ORDER_ID), ap: '0', aq: PART, tp: PRICES[side][field], p: '0', wt: 'CONTRACT_PRICE', R: true, cp: false, pP: false,
      },
    });

    const accountReport: FuturesAccountUpdate = {
      e: 'ACCOUNT_UPDATE',
      E: EVENT_TIME,
      T: EVENT_TIME,
      a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: amountHeld(side, REST), ep: ENTRY_PRICE, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
    };

    const fillReport = (field: Field, algoId: string): FuturesOrderUpdate => ({
      e: 'ORDER_TRADE_UPDATE',
      E: EVENT_TIME,
      T: EVENT_TIME,
      o: {
        s: SYMBOL, c: 'web_by_hand', S: CLOSING_SIDE[side], o: 'MARKET', f: 'GTC', q: PART, p: '0', ap: PRICES[side][field], sp: '0', x: 'TRADE', X: 'FILLED',
        i: FILLED_ORDER_ID, l: PART, z: PART, L: PRICES[side][field], n: '0.01', N: 'USDT', T: EVENT_TIME, t: 1, rp: field === 'takeProfit' ? '30' : '-20', ps: 'BOTH',
        st: 'ALGO_CONDITION', si: Number(algoId),
      },
    });

    const checkAtPrice = async (price: number): Promise<void> => {
      priceStream.lastPositionCheck.clear();
      await priceStream.processPriceUpdate({ symbol: SYMBOL, price, timestamp: Date.now(), marketType: 'FUTURES' });
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(price);
      await positionMonitorService.checkPosition(await onlyTrade()).catch(() => undefined);
    };

    describe.each<Field>(['takeProfit', 'stopLoss'])('as a %s', (field) => {
      it.each(['account report first', 'order report first'])('reduces the trade and leaves the rest open with its own order, %s', async (delivery) => {
        vi.spyOn(positionMonitorService, 'updatePrice').mockResolvedValue(undefined);
        const other = oppositeOf(field);
        api.leaveOnExchange(amountHeld(side, SIZE));
        await openTradeWithout(field, side);
        const algoId = placeOrder(field, { side, quantity: PART, issuedBy: 'hand' });
        await syncOrders();

        await handleAlgoOrderUpdate(stream, wallet.id, triggerReport(field, algoId));
        await api.fireAlgoOrder(algoId, PART);
        api.leaveOnExchange(amountHeld(side, REST));
        const reports = [
          () => handleAccountUpdate(stream, wallet.id, accountReport),
          () => handleOrderUpdate(stream, wallet.id, fillReport(field, algoId)),
        ];
        for (const report of delivery === 'account report first' ? reports : reports.reverse()) await report();
        await checkAtPrice(priceBeyond(side, field));
        await runResizes();
        await checkAtPrice(priceBeyond(side, field));
        await syncOrders();

        expect(submitExitOrder).not.toHaveBeenCalled();
        expect(api.marketOrdersReceived()).toEqual([]);
        const trade = await onlyTrade();
        expect({ status: trade.status, quantity: parseFloat(trade.quantity) }).toEqual({ status: 'open', quantity: parseFloat(REST) });
        expect(await legOf(field)).toEqual(EMPTY);
        expect(openOrdersOf(field)).toEqual([]);
        const [orderOfTheRest] = openOrdersOf(other);
        expect(openOrdersOf(other)).toEqual([{ algoId: expect.any(String), quantity: REST, price: parseFloat(PRICES[side][other]) }]);
        expect(await legOf(other)).toEqual({ algoId: orderOfTheRest?.algoId, price: orderOfTheRest?.price });
      });
    });
  });
});
