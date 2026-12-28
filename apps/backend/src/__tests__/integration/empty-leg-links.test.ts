import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, tradeExecutions, type TradeExecution, type User, type Wallet } from '../../db/schema';
import type { FuturesAccountUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi, type OrderIssuer } from '../helpers/fake-futures-stream-api';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '50000';
const SIZE = '0.015';
const SIZE_AFTER_THE_ADD = '0.018';
const OTHER_SIZE = '0.004';
const SIZE_OF_BOTH_TRADES = '0.019';
const EVENT_TIME = 1_782_000_000_000;
const PRICE_THE_OWNER_TYPED = '51000';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

const { socket } = vi.hoisted(() => ({
  socket: { emitPositionUpdate: vi.fn(), emitNotification: vi.fn(), emitRiskAlert: vi.fn(), emitOrderUpdate: vi.fn(), emitOrderCancelled: vi.fn(), emitWalletUpdate: vi.fn() },
}));

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => socket,
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../services/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
  }),
}));

import { binanceFuturesUserStreamService as stream } from '../../services/binance-futures-user-stream';
import { binancePriceStreamService } from '../../services/binance-price-stream';
import { followUpOldProtectionOrder } from '../../services/old-protection-order';
import { OrderSyncService } from '../../services/order-sync';
import { runStartupAudit } from '../../services/startup-audit';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { runEntryPlacement } from '../../services/user-stream/entry-placement';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';

type Field = 'stopLoss' | 'takeProfit';
type OrderType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';

const LEGS = {
  stopLoss: { type: 'STOP_MARKET', price: '48151.3', otherPrice: '47000', algoColumn: 'stopLossAlgoId', isAlgoColumn: 'stopLossIsAlgo' },
  takeProfit: { type: 'TAKE_PROFIT_MARKET', price: '53490.8', otherPrice: '55000', algoColumn: 'takeProfitAlgoId', isAlgoColumn: 'takeProfitIsAlgo' },
} as const;

const oppositeOf = (field: Field): Field => (field === 'stopLoss' ? 'takeProfit' : 'stopLoss');

const syncOrders = async (): Promise<void> => {
  const [result] = await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
  expect(result?.errors).toEqual([]);
};

const auditProtection = async (): Promise<void> => {
  const [summary] = await runStartupAudit({ checks: ['protection'] });
  expect(summary?.errors).toEqual([]);
};

const RUNS = [
  { name: 'order sync', run: syncOrders },
  { name: 'startup audit', run: auditProtection },
];

interface PlacedOrder {
  price?: string;
  quantity?: string;
  issuedBy?: OrderIssuer;
  side?: 'BUY' | 'SELL';
  reduceOnly?: boolean;
  closePosition?: boolean;
}

const placeOrder = (field: Field, { price = LEGS[field].price, quantity = SIZE, issuedBy = 'hand', side = 'SELL', reduceOnly = true, closePosition = false }: PlacedOrder = {}): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side, type: LEGS[field].type, triggerPrice: price, quantity, reduceOnly, closePosition }, issuedBy);

const openOrdersOf = (type: OrderType) => exchange.openAlgoOrders(type).map(({ algoId, quantity, triggerPrice }) => ({ algoId, quantity, price: parseFloat(triggerPrice ?? '0') }));

const readTrade = async (id: string): Promise<TradeExecution> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

const legOf = async (id: string, field: Field) => {
  const trade = await readTrade(id);
  return { algoId: trade[LEGS[field].algoColumn], price: trade[field] === null ? null : parseFloat(trade[field]) };
};

const EMPTY = { algoId: null, price: null };

describe('an open order on the exchange and the trade whose stop or target is empty', () => {
  let user: User;
  let session: Awaited<ReturnType<typeof createAuthenticatedUser>>['session'];
  let wallet: Wallet;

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
    ({ user, session } = await createAuthenticatedUser());
    wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
  });

  afterEach(() => {
    stream.shutdown();
    stream.connections.clear();
    vi.restoreAllMocks();
  });

  const openTrade = (values: Partial<Parameters<typeof createTestTradeExecution>[0]> = {}): Promise<TradeExecution> =>
    createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: SIZE, ...values });

  const openTradeWithout = async (field: Field): Promise<TradeExecution> => {
    const linked = oppositeOf(field);
    const trade = await openTrade({ [linked]: LEGS[linked].price, [LEGS[linked].algoColumn]: placeOrder(linked, { issuedBy: 'app' }) });
    await getTestDatabase().update(tradeExecutions).set({ stopLossIsAlgo: true, takeProfitIsAlgo: true }).where(eq(tradeExecutions.id, trade.id));
    return trade;
  };

  const runEveryScheduledResizeAtOnce = () => {
    const runs: Array<Promise<unknown>> = [];
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId, walletId, symbol) => {
      runs.push(executeDebouncedSlTpUpdate(stream, executionId, walletId, symbol));
    });
    return async (): Promise<number> => (await Promise.all(runs)).length;
  };

  const fillAnAdd = async (): Promise<void> => {
    api.leaveOnExchange(SIZE_AFTER_THE_ADD);
    const report: FuturesAccountUpdate = {
      e: 'ACCOUNT_UPDATE',
      E: EVENT_TIME,
      T: EVENT_TIME,
      a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: SIZE_AFTER_THE_ADD, ep: ENTRY_PRICE, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
    };
    await handleAccountUpdate(stream, wallet.id, report);
  };

  describe.each(RUNS)('$name', ({ run }) => {
    describe.each<Field>(['takeProfit', 'stopLoss'])('with an empty %s', (field) => {
      const { type, price, otherPrice, algoColumn, isAlgoColumn } = LEGS[field];

      it('links the order with its price, and an add then leaves one stop and one target of the new size', async () => {
        const invalidate = vi.spyOn(binancePriceStreamService, 'invalidateExecutionCache');
        const resizesDone = runEveryScheduledResizeAtOnce();
        const trade = await openTradeWithout(field);
        const algoId = placeOrder(field);

        await run();

        const linked = await readTrade(trade.id);
        expect(await legOf(trade.id, field)).toEqual({ algoId, price: parseFloat(price) });
        expect(linked[isAlgoColumn]).toBe(true);
        expect(openOrdersOf(type)).toEqual([{ algoId, quantity: SIZE, price: parseFloat(price) }]);
        expect(invalidate).toHaveBeenCalledWith(SYMBOL);
        expect(socket.emitPositionUpdate).toHaveBeenCalledWith(wallet.id, expect.objectContaining({ id: trade.id, [algoColumn]: algoId }));
        expect(socket.emitNotification).not.toHaveBeenCalled();

        await fillAnAdd();

        expect(await resizesDone()).toBe(1);
        for (const leg of ['stopLoss', 'takeProfit'] as const) {
          const orders = openOrdersOf(LEGS[leg].type);
          expect(orders).toEqual([{ algoId: expect.any(String), quantity: SIZE_AFTER_THE_ADD, price: parseFloat(LEGS[leg].price) }]);
          expect(await legOf(trade.id, leg)).toEqual({ algoId: orders[0]?.algoId, price: parseFloat(LEGS[leg].price) });
        }
      });

      it('links an order that closes the whole position', async () => {
        const trade = await openTradeWithout(field);
        const algoId = placeOrder(field, { quantity: '0', reduceOnly: false, closePosition: true });

        await run();

        expect(await legOf(trade.id, field)).toEqual({ algoId, price: parseFloat(price) });
      });

      it('links nothing when two orders of the same origin fit', async () => {
        const trade = await openTradeWithout(field);
        placeOrder(field);
        placeOrder(field, { price: otherPrice });

        await run();

        expect(await legOf(trade.id, field)).toEqual(EMPTY);
        expect(openOrdersOf(type)).toHaveLength(2);
      });

      it('prefers the order the app placed over one placed by hand', async () => {
        const trade = await openTradeWithout(field);
        placeOrder(field);
        const ofTheApp = placeOrder(field, { price: otherPrice, issuedBy: 'app' });

        await run();

        expect(await legOf(trade.id, field)).toEqual({ algoId: ofTheApp, price: parseFloat(otherPrice) });
      });

      it('gives the order to the only trade of that size, and to none when two have it', async () => {
        api.leaveOnExchange(SIZE_OF_BOTH_TRADES);
        const large = await openTrade();
        const small = await openTrade({ quantity: OTHER_SIZE });
        const algoId = placeOrder(field, { quantity: OTHER_SIZE });

        await run();

        expect(await legOf(small.id, field)).toEqual({ algoId, price: parseFloat(price) });
        expect(await legOf(large.id, field)).toEqual(EMPTY);

        await getTestDatabase().update(tradeExecutions).set({ quantity: OTHER_SIZE, [field]: null, [algoColumn]: null }).where(eq(tradeExecutions.walletId, wallet.id));
        await run();

        expect(await legOf(small.id, field)).toEqual(EMPTY);
        expect(await legOf(large.id, field)).toEqual(EMPTY);
      });

      it('does not give the order to a trade when another of the same size already has its own', async () => {
        api.leaveOnExchange('0.03');
        const own = placeOrder(field, { issuedBy: 'app' });
        await openTrade({ [field]: price, [algoColumn]: own });
        const other = await openTrade();
        placeOrder(field, { price: otherPrice });

        await run();

        expect(await legOf(other.id, field)).toEqual(EMPTY);
      });

      it('does not link an order that can open a position, is on the opening side or came from the ticket', async () => {
        const trade = await openTradeWithout(field);
        placeOrder(field, { reduceOnly: false });
        placeOrder(field, { side: 'BUY' });
        const orderId = placeOrder(field, { issuedBy: 'app' });
        await createTestOrder({ userId: user.id, walletId: wallet.id, orderId, symbol: SYMBOL, side: 'SELL', type, price, origQty: SIZE, executedQty: '0', status: 'NEW' });

        await run();

        expect(await legOf(trade.id, field)).toEqual(EMPTY);
      });

      it('waits while the order is new, the entry is still placing its protection or the order is being cancelled', async () => {
        const trade = await openTradeWithout(field);
        const algoId = placeOrder(field);
        const read = api.apiClient.getOpenAlgoOrders.bind(api.apiClient);
        const newOrders = vi.spyOn(api.apiClient, 'getOpenAlgoOrders').mockImplementation(async (params) =>
          (await read(params)).map((order) => ({ ...order, createTime: Date.now() })));
        await run();
        expect(await legOf(trade.id, field)).toEqual(EMPTY);
        newOrders.mockRestore();

        let finishPlacement: () => void = () => undefined;
        const placement = runEntryPlacement(trade.id, () => new Promise((resolve) => { finishPlacement = resolve; }));
        await run();
        expect(await legOf(trade.id, field)).toEqual(EMPTY);
        finishPlacement();
        await placement;

        await run();
        expect(await legOf(trade.id, field)).toEqual({ algoId, price: parseFloat(price) });
      });

      it('does not link a replaced order whose cancel is being tried again', async () => {
        const trade = await openTradeWithout(field);
        const orderId = placeOrder(field, { issuedBy: 'app' });
        followUpOldProtectionOrder({ walletId: wallet.id, symbol: SYMBOL, leg: field === 'stopLoss' ? 'STOP_LOSS' : 'TAKE_PROFIT', orderId, cancel: async () => null });

        await run();

        expect(await legOf(trade.id, field)).toEqual(EMPTY);
      });

      it('leaves the leg empty when the owner removes it after the open orders were read', async () => {
        const trade = await openTrade({ [field]: price, [algoColumn]: placeOrder(field, { issuedBy: 'app' }) });
        const ordersRead = vi.spyOn(api.apiClient, 'getOpenAlgoOrders');
        const positions = api.holdNextPositionRead();
        const running = run();
        await positions.reached;
        await vi.waitFor(() => expect(ordersRead.mock.settledResults[0]?.type).toBe('fulfilled'));

        await createAuthenticatedCaller(user, session).trading.cancelIndividualProtectionOrder({ executionIds: [trade.id], type: field });
        positions.release();
        await running;

        expect(openOrdersOf(type)).toEqual([]);
        expect(await legOf(trade.id, field)).toEqual(EMPTY);
      });

      it('keeps the level the owner sets while the order is being confirmed', async () => {
        const trade = await openTradeWithout(field);
        placeOrder(field);
        const ownLevel = { algoId: '7999999999', price: parseFloat(PRICE_THE_OWNER_TYPED) };
        const read = api.apiClient.getOpenAlgoOrders.bind(api.apiClient);
        vi.spyOn(api.apiClient, 'getOpenAlgoOrders')
          .mockImplementationOnce(read)
          .mockImplementationOnce(async (params) => {
            await getTestDatabase().update(tradeExecutions).set({ [field]: PRICE_THE_OWNER_TYPED, [algoColumn]: ownLevel.algoId }).where(eq(tradeExecutions.id, trade.id));
            return read(params);
          });

        await run();

        expect(await legOf(trade.id, field)).toEqual(ownLevel);
      });

      it.each<{ issuedBy: OrderIssuer; sizeAfter: string }>([
        { issuedBy: 'app', sizeAfter: SIZE },
        { issuedBy: 'hand', sizeAfter: OTHER_SIZE },
      ])('links an order of another size placed by: $issuedBy, and it then covers $sizeAfter', async ({ issuedBy, sizeAfter }) => {
        const resizesDone = runEveryScheduledResizeAtOnce();
        const trade = await openTradeWithout(field);
        const algoId = placeOrder(field, { quantity: OTHER_SIZE, issuedBy });

        await run();

        expect(await resizesDone()).toBe(issuedBy === 'app' ? 1 : 0);
        const orders = openOrdersOf(type);
        expect(orders).toEqual([{ algoId: expect.any(String), quantity: sizeAfter, price: parseFloat(price) }]);
        expect(orders[0]?.algoId === algoId).toBe(issuedBy === 'hand');
        expect(await legOf(trade.id, field)).toEqual({ algoId: orders[0]?.algoId, price: parseFloat(price) });
      });
    });
  });

  it('links once when the startup audit and the order sync run together', async () => {
    const trade = await openTradeWithout('takeProfit');
    const algoId = placeOrder('takeProfit');

    await Promise.all([auditProtection(), syncOrders()]);

    expect(await legOf(trade.id, 'takeProfit')).toEqual({ algoId, price: parseFloat(LEGS.takeProfit.price) });
    expect(socket.emitPositionUpdate).toHaveBeenCalledTimes(1);
    expect(openOrdersOf('TAKE_PROFIT_MARKET')).toHaveLength(1);
    expect(openOrdersOf('STOP_MARKET')).toHaveLength(1);
  });

  it('order sync leaves a leg that has a price of its own to an order at that price', async () => {
    const trade = await openTrade({ stopLoss: LEGS.stopLoss.price });
    placeOrder('stopLoss', { price: LEGS.stopLoss.otherPrice });

    await syncOrders();
    expect(await legOf(trade.id, 'stopLoss')).toEqual({ algoId: null, price: parseFloat(LEGS.stopLoss.price) });

    const atItsPrice = placeOrder('stopLoss');
    await syncOrders();
    expect(await legOf(trade.id, 'stopLoss')).toEqual({ algoId: atItsPrice, price: parseFloat(LEGS.stopLoss.price) });
  });

  it('startup audit does not cancel, as orphans, orders that could be the missing target of a trade', async () => {
    await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id });
    await getTestDatabase().update(autoTradingConfig).set({ autoCancelOrphans: true }).where(eq(autoTradingConfig.walletId, wallet.id));
    const trade = await openTradeWithout('takeProfit');
    placeOrder('takeProfit', { issuedBy: 'app' });
    placeOrder('takeProfit', { issuedBy: 'app', price: LEGS.takeProfit.otherPrice });

    await auditProtection();

    expect(openOrdersOf('TAKE_PROFIT_MARKET')).toHaveLength(2);
    expect(await legOf(trade.id, 'takeProfit')).toEqual(EMPTY);
  });

  it('startup audit in dry run changes nothing', async () => {
    const trade = await openTradeWithout('takeProfit');
    placeOrder('takeProfit');

    const [summary] = await runStartupAudit({ checks: ['protection'], dryRun: true });

    expect(summary?.fixed).toBe(1);
    expect(await legOf(trade.id, 'takeProfit')).toEqual(EMPTY);
  });
});
