import type { WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import type { MockInstance } from 'vitest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { orders, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import type { OrderIssuer } from '../helpers/fake-futures-stream-api';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const RESTING_ENTRY_PRICE = '98';
const EXIT_FEE = '0.0005';
const LEVERAGE = 1;
const EXIT_ORDER_ID = 912345678901;
const TRIGGERED_ALGO_ID = '4000001122339999';
const EXCHANGE_UNREACHABLE = 'Network timeout';

type EntryOrderKind = 'LIMIT' | 'STOP_MARKET';
type EntryOwner = { userId: string; walletId: string };
type PendingEntryOrigin = 'placedByTheApp' | 'adoptedByTheAudit';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: async () => ({ fetched: 0, inserted: 0, linked: 0 }),
}));

vi.mock('../../services/user-stream/orders-after-close', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/orders-after-close')>();
  return { ...actual, cancelStoredProtectionOrders: vi.fn(actual.cancelStoredProtectionOrders) };
});

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { cancelStoredProtectionOrders } from '../../services/user-stream/orders-after-close';
import { handleExitFill } from '../../services/user-stream/handle-exit-fill';

const placeEntryOrder = (kind: EntryOrderKind, issuedBy: OrderIssuer): string =>
  kind === 'LIMIT'
    ? api.placeRegularOrder({ issuedBy })
    : api.placeAlgoOrder({ symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', triggerPrice: RESTING_ENTRY_PRICE, quantity: QUANTITY }, issuedBy);

const placeTicketReduceOrders = (): { limit: string; conditional: string } => ({
  limit: api.placeRegularOrder({ reduceOnly: true }),
  conditional: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true }),
});

const recordOrderRow = (owner: EntryOwner, orderId: string, type: string) =>
  createTestOrder({ ...owner, orderId, symbol: SYMBOL, side: 'BUY', type, price: RESTING_ENTRY_PRICE, origQty: QUANTITY, executedQty: '0', status: 'NEW' });

const recordPendingEntry = async (owner: EntryOwner, kind: EntryOrderKind, orderId: string, origin: PendingEntryOrigin): Promise<string> => {
  await recordOrderRow(owner, orderId, kind);
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    ...owner,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: RESTING_ENTRY_PRICE,
    limitEntryPrice: RESTING_ENTRY_PRICE,
    quantity: QUANTITY,
    entryOrderId: orderId,
    entryOrderType: kind,
    status: 'pending',
    openedAt: new Date(),
    marketType: 'FUTURES',
    ...(origin === 'adoptedByTheAudit' ? { exitSource: 'MANUAL' } : { leverage: LEVERAGE }),
  });
  return executionId;
};

const openOrderIdsOnExchange = async (): Promise<string[]> => [
  ...exchange.openRegularOrderIds(),
  ...(await exchange.client.getOpenAlgoOrders(SYMBOL)).map((order) => order.algoId),
];

const executionStatusOf = async (executionId: string): Promise<TradeExecution['status'] | undefined> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  return stored?.status;
};

const orderRowStatusOf = async (orderId: string): Promise<string | undefined> => {
  const [stored] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId)).limit(1);
  return stored?.status;
};

const otherOpenEntriesOf = async (entry: TradeExecution): Promise<TradeExecution[]> => {
  const open = await getTestDatabase()
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, entry.walletId), eq(tradeExecutions.status, 'open')));
  return open.filter(({ id }) => id !== entry.id);
};

describe('orders left on the symbol after the last open entry of a live futures wallet closes', () => {
  let stream: BinanceFuturesUserStreamService;
  let postCloseWork: MockInstance[];

  const openLiveEntry = async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const owner = { userId: user.id, walletId: wallet.id };
    const takeProfitOrder = api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: TARGET_PRICE, quantity: QUANTITY, reduceOnly: true });
    const entry = await createTestTradeExecution({
      ...owner,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      quantity: QUANTITY,
      stopLoss: STOP_PRICE,
      stopLossAlgoId: TRIGGERED_ALGO_ID,
      takeProfit: TARGET_PRICE,
      takeProfitAlgoId: takeProfitOrder,
      leverage: LEVERAGE,
    });
    return { owner, entry };
  };

  const closeByItsStop = async (entry: TradeExecution): Promise<void> => {
    await handleExitFill({
      orderType: 'MARKET',
      ctx: stream,
      walletId: entry.walletId,
      execution: entry,
      symbol: SYMBOL,
      orderId: EXIT_ORDER_ID,
      avgPrice: STOP_PRICE,
      lastFilledPrice: STOP_PRICE,
      executedQty: QUANTITY,
      commission: EXIT_FEE,
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      fromOwnProtectionOrder: true,
      lastFilledQuantity: parseFloat(QUANTITY),
      commissionAsset: 'USDT', filledAt: Date.now(),
      otherEntriesOnSide: await otherOpenEntriesOf(entry),
    });
    await vi.waitFor(() => expect(stream.cancelPendingEntryOrders).toHaveBeenCalledTimes(2));
    await Promise.all(postCloseWork.flatMap((work) => work.mock.results.map((result): unknown => result.value)));
    await Promise.all(vi.mocked(cancelStoredProtectionOrders).mock.results.map((result): unknown => result.value));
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
    vi.mocked(cancelStoredProtectionOrders).mockClear();
    stream = new BinanceFuturesUserStreamService();
    postCloseWork = [vi.spyOn(stream, 'cancelPendingEntryOrders'), vi.spyOn(stream, 'closeResidualPosition')];
  });

  afterEach(() => {
    stream.stop();
  });

  it('cancels the pending entries the app placed, limit and conditional, and marks their executions cancelled', async () => {
    const { owner, entry } = await openLiveEntry();
    const limitEntry = await recordPendingEntry(owner, 'LIMIT', placeEntryOrder('LIMIT', 'app'), 'placedByTheApp');
    const conditionalEntry = await recordPendingEntry(owner, 'STOP_MARKET', placeEntryOrder('STOP_MARKET', 'app'), 'placedByTheApp');

    await closeByItsStop(entry);

    expect(await openOrderIdsOnExchange()).toEqual([]);
    expect([await executionStatusOf(limitEntry), await executionStatusOf(conditionalEntry)]).toEqual(['cancelled', 'cancelled']);
  });

  it('cancels the resting ticket orders the app placed that belong to no execution', async () => {
    const { owner, entry } = await openLiveEntry();
    const ticketOrders = placeTicketReduceOrders();
    await recordOrderRow(owner, ticketOrders.limit, 'LIMIT');
    await recordOrderRow(owner, ticketOrders.conditional, 'STOP_MARKET');

    await closeByItsStop(entry);

    expect(await openOrderIdsOnExchange()).toEqual([]);
  });

  it.each<EntryOrderKind>(['LIMIT', 'STOP_MARKET'])(
    'leaves a %s entry order placed by hand on Binance and keeps the execution the audit adopted for it pending',
    async (kind) => {
      const { owner, entry } = await openLiveEntry();
      const handPlacedOrder = placeEntryOrder(kind, 'hand');
      const adoptedEntry = await recordPendingEntry(owner, kind, handPlacedOrder, 'adoptedByTheAudit');

      await closeByItsStop(entry);

      expect(await openOrderIdsOnExchange()).toEqual([handPlacedOrder]);
      expect(await executionStatusOf(adoptedEntry)).toBe('pending');
      expect(await orderRowStatusOf(handPlacedOrder)).toBe('NEW');
    },
  );

  it('leaves an order placed by hand on Binance that was only imported into the order rows', async () => {
    const { owner, entry } = await openLiveEntry();
    const handPlacedOrder = placeEntryOrder('LIMIT', 'hand');
    await recordOrderRow(owner, handPlacedOrder, 'LIMIT');

    await closeByItsStop(entry);

    expect(await openOrderIdsOnExchange()).toEqual([handPlacedOrder]);
    expect(await orderRowStatusOf(handPlacedOrder)).toBe('NEW');
  });

  it('leaves an order placed by hand on Binance that the app has no record of', async () => {
    const { entry } = await openLiveEntry();
    const handPlacedOrders = [placeEntryOrder('LIMIT', 'hand'), placeEntryOrder('STOP_MARKET', 'hand')];

    await closeByItsStop(entry);

    expect(await openOrderIdsOnExchange()).toEqual(handPlacedOrders);
  });

  it('cancels nothing by guess and leaves the pending entries of the app in place when the open orders cannot be read', async () => {
    const { owner, entry } = await openLiveEntry();
    const appEntryOrder = placeEntryOrder('LIMIT', 'app');
    const appEntry = await recordPendingEntry(owner, 'LIMIT', appEntryOrder, 'placedByTheApp');
    const handPlacedOrder = placeEntryOrder('LIMIT', 'hand');
    const ticketOrders = placeTicketReduceOrders();
    api.failOpenOrderReads(new Error(EXCHANGE_UNREACHABLE));

    await closeByItsStop(entry);

    expect((await openOrderIdsOnExchange()).sort()).toEqual([appEntryOrder, handPlacedOrder, ticketOrders.limit, ticketOrders.conditional].sort());
    expect(await executionStatusOf(appEntry)).toBe('pending');
    expect(await executionStatusOf(entry.id)).toBe('closed');
  });

  it('cancels the protection orders of another entry it closes because the exchange position is already flat', async () => {
    const { owner, entry } = await openLiveEntry();
    const otherEntry = await createTestTradeExecution({
      ...owner,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      quantity: QUANTITY,
      stopLoss: STOP_PRICE,
      stopLossAlgoId: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true }),
      takeProfit: TARGET_PRICE,
      takeProfitAlgoId: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: TARGET_PRICE, quantity: QUANTITY, reduceOnly: true }),
      leverage: LEVERAGE,
    });
    const handPlacedOrder = placeEntryOrder('LIMIT', 'hand');

    await closeByItsStop(entry);

    expect(await executionStatusOf(otherEntry.id)).toBe('closed');
    expect(await openOrderIdsOnExchange()).toEqual([handPlacedOrder]);
  });

  describe('when it closes the other entries of a symbol whose exchange position is already flat', () => {
    const openOtherEntry = (owner: EntryOwner) =>
      createTestTradeExecution({
        ...owner,
        symbol: SYMBOL,
        side: 'LONG',
        entryPrice: ENTRY_PRICE,
        quantity: QUANTITY,
        stopLoss: STOP_PRICE,
        stopLossAlgoId: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true }),
        leverage: LEVERAGE,
      });

    it('cancels the resting orders and the pending entries the app placed and leaves an order placed by hand', async () => {
      const { owner, entry } = await openLiveEntry();
      const otherEntry = await openOtherEntry(owner);
      placeTicketReduceOrders();
      const appEntry = await recordPendingEntry(owner, 'LIMIT', placeEntryOrder('LIMIT', 'app'), 'placedByTheApp');
      const handPlacedOrder = placeEntryOrder('LIMIT', 'hand');

      await closeByItsStop(entry);

      expect(await executionStatusOf(otherEntry.id)).toBe('closed');
      expect(await executionStatusOf(appEntry)).toBe('cancelled');
      expect(await openOrderIdsOnExchange()).toEqual([handPlacedOrder]);
    });

    it('cancels no resting order by guess when the open orders cannot be read', async () => {
      const { owner, entry } = await openLiveEntry();
      const otherEntry = await openOtherEntry(owner);
      const ticketOrders = placeTicketReduceOrders();
      api.failOpenOrderReads(new Error(EXCHANGE_UNREACHABLE));

      await closeByItsStop(entry);

      expect(await executionStatusOf(otherEntry.id)).toBe('closed');
      expect((await openOrderIdsOnExchange()).sort()).toEqual([ticketOrders.limit, ticketOrders.conditional].sort());
    });
  });

  it('sends no order and cancels none while another entry of the symbol is still open on the exchange', async () => {
    const { owner, entry } = await openLiveEntry();
    const otherEntryOrders = [
      api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true }),
      api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: TARGET_PRICE, quantity: QUANTITY, reduceOnly: true }),
    ];
    const otherEntry = await createTestTradeExecution({
      ...owner,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      quantity: QUANTITY,
      stopLoss: STOP_PRICE,
      stopLossAlgoId: otherEntryOrders[0],
      takeProfit: TARGET_PRICE,
      takeProfitAlgoId: otherEntryOrders[1],
      leverage: LEVERAGE,
    });
    const ticketOrders = placeTicketReduceOrders();
    api.leaveOnExchange(QUANTITY);

    await closeByItsStop(entry);

    expect(await executionStatusOf(entry.id)).toBe('closed');
    expect(api.marketOrdersReceived()).toEqual([]);
    expect(await executionStatusOf(otherEntry.id)).toBe('open');
    expect((await openOrderIdsOnExchange()).sort()).toEqual([...otherEntryOrders, ticketOrders.limit, ticketOrders.conditional].sort());
  });

  it('leaves the order of a pending entry that the pending entry cancel could not process', async () => {
    const { owner, entry } = await openLiveEntry();
    const appEntryOrder = placeEntryOrder('STOP_MARKET', 'app');
    const appEntry = await recordPendingEntry(owner, 'STOP_MARKET', appEntryOrder, 'placedByTheApp');
    placeTicketReduceOrders();
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, entry.id));

    api.failOpenOrderReads(new Error(EXCHANGE_UNREACHABLE));
    await stream.cancelPendingEntryOrders(entry.walletId, SYMBOL, entry.id);
    api.answerOpenOrderReads();
    await stream.closeResidualPosition(entry.walletId, SYMBOL, entry.id);

    expect(await openOrderIdsOnExchange()).toEqual([appEntryOrder]);
    expect(await executionStatusOf(appEntry)).toBe('pending');
  });
});
