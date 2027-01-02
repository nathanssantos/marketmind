import type { WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import type { MockInstance } from 'vitest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import type { TrackedFill } from '../../services/user-stream/fill-reports';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const HALF_QUANTITY = '0.005';
const ENTRY_PRICE = '100';
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const PRICE_IN_PROFIT = '110';
const PRICE_AT_A_LOSS = '97';
const EXIT_FEE = '0.0005';
const LEVERAGE = 1;
const EXIT_ORDER_ID = 912345678901;
const TRIGGERED_ALGO_ID = '4000001122339999';
const FILLED_REGULAR_ORDER_ID = '912345679999';

type ProtectionLeg = 'stopLoss' | 'takeProfit';
type ExitFill = {
  attributedTo: ProtectionLeg | 'algoTrigger';
  price: string;
  quantity: string;
  isLiquidation?: boolean;
  reportedSizeLeft?: number;
};
type ProtectionOrderType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
type EntryLinks = Pick<
  TradeExecution,
  'stopLossAlgoId' | 'stopLossOrderId' | 'stopLossIsAlgo' | 'takeProfitAlgoId' | 'takeProfitOrderId' | 'takeProfitIsAlgo' | 'exitReason'
>;
type EntryOwner = { userId: string; walletId: string };
type ProtectionOrders = { stopLoss: string; takeProfit: string };

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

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

const placeOnExchange = (type: ProtectionOrderType): string =>
  api.placeAlgoOrder({
    symbol: SYMBOL,
    side: 'SELL',
    type,
    triggerPrice: type === 'STOP_MARKET' ? STOP_PRICE : TARGET_PRICE,
    quantity: QUANTITY,
    reduceOnly: true,
  });

const placeBothOnExchange = (): ProtectionOrders => ({
  stopLoss: placeOnExchange('STOP_MARKET'),
  takeProfit: placeOnExchange('TAKE_PROFIT_MARKET'),
});

const openAlgoIds = (type: ProtectionOrderType): string[] => exchange.openAlgoOrders(type).map((order) => order.algoId);

const openEntry = async (owner: EntryOwner, links: Partial<EntryLinks>): Promise<TradeExecution> => {
  const entry = await createTestTradeExecution({
    ...owner,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    stopLoss: STOP_PRICE,
    takeProfit: TARGET_PRICE,
    leverage: LEVERAGE,
  });
  const [linked] = await getTestDatabase().update(tradeExecutions).set(links).where(eq(tradeExecutions.id, entry.id)).returning();
  if (!linked) throw new Error(`Execution ${entry.id} not found`);
  return linked;
};

const otherOpenEntriesOf = async (entry: TradeExecution): Promise<TradeExecution[]> => {
  const open = await getTestDatabase()
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, entry.walletId), eq(tradeExecutions.status, 'open')));
  return open.filter(({ id }) => id !== entry.id);
};

const reportedFillOf = (quantity: string, positionAmt: number): TrackedFill => ({
  key: SYMBOL,
  transactionTime: 0,
  change: -parseFloat(quantity),
  report: { transactionTime: 0, positionAmt, entryPrice: 0, change: -parseFloat(quantity) },
});

const readExecution = async (executionId: string): Promise<TradeExecution> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored;
};

describe('protection orders on the exchange after an exit fill on a futures entry', () => {
  let stream: BinanceFuturesUserStreamService;
  let postCloseWork: MockInstance[];
  let resizeOfBothLegs: MockInstance;

  const exitFill = async (entry: TradeExecution, fill: ExitFill): Promise<void> => {
    await handleExitFill({
      orderType: 'MARKET',
      ctx: stream,
      walletId: entry.walletId,
      execution: entry,
      symbol: SYMBOL,
      orderId: EXIT_ORDER_ID,
      avgPrice: fill.price,
      lastFilledPrice: fill.price,
      executedQty: fill.quantity,
      commission: EXIT_FEE,
      isStopOrder: fill.attributedTo === 'stopLoss',
      isAlgoTriggerFill: fill.attributedTo === 'algoTrigger',
      isLiquidation: fill.isLiquidation ?? false,
      fromOwnProtectionOrder: [entry.stopLossOrderId, entry.stopLossAlgoId, entry.takeProfitOrderId, entry.takeProfitAlgoId].includes(String(EXIT_ORDER_ID)),
      lastFilledQuantity: parseFloat(fill.quantity),
      commissionAsset: 'USDT',
      filledAt: Date.now(),
      otherEntriesOnSide: await otherOpenEntriesOf(entry),
      ...(fill.reportedSizeLeft === undefined ? {} : { trackedFill: reportedFillOf(fill.quantity, fill.reportedSizeLeft) }),
    });
    await Promise.all(postCloseWork.flatMap((work) => work.mock.results.map((result): unknown => result.value)));
    await Promise.all(vi.mocked(cancelStoredProtectionOrders).mock.results.map((result): unknown => result.value));
  };

  const exitFillOf = (entry: TradeExecution, filledLeg: ProtectionLeg): Promise<void> =>
    exitFill(entry, { attributedTo: filledLeg, price: filledLeg === 'stopLoss' ? STOP_PRICE : TARGET_PRICE, quantity: QUANTITY });

  const partialCloseOf = (entry: TradeExecution, outcome: 'inProfit' | 'atALoss'): Promise<void> => {
    api.leaveOnExchange(HALF_QUANTITY);
    return exitFill(entry, {
      attributedTo: outcome === 'inProfit' ? 'takeProfit' : 'stopLoss',
      price: outcome === 'inProfit' ? PRICE_IN_PROFIT : PRICE_AT_A_LOSS,
      quantity: HALF_QUANTITY,
    });
  };

  const openLiveWallet = async (): Promise<EntryOwner> => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    return { userId: user.id, walletId: wallet.id };
  };

  const openLiveSymbolSharedWithAnotherEntry = async () => {
    const owner = await openLiveWallet();
    const otherEntryOrders = placeBothOnExchange();
    await openEntry(owner, {
      stopLossAlgoId: otherEntryOrders.stopLoss,
      stopLossIsAlgo: true,
      takeProfitAlgoId: otherEntryOrders.takeProfit,
      takeProfitIsAlgo: true,
    });
    api.leaveOnExchange(QUANTITY);
    return { owner, otherEntryOrders };
  };

  const openEntryWithBothOrdersOnExchange = (owner: EntryOwner): Promise<TradeExecution> => {
    const orders = placeBothOnExchange();
    return openEntry(owner, { stopLossAlgoId: orders.stopLoss, takeProfitAlgoId: orders.takeProfit });
  };

  const expectOnlyTheOrdersOfTheOtherEntry = (otherEntryOrders: ProtectionOrders): void => {
    expect(openAlgoIds('STOP_MARKET')).toEqual([otherEntryOrders.stopLoss]);
    expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([otherEntryOrders.takeProfit]);
    expect(exchange.openRegularOrderIds()).toEqual([]);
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
    resizeOfBothLegs = vi.spyOn(stream, 'scheduleProtectionResize').mockImplementation(() => undefined);
  });

  afterEach(() => {
    stream.stop();
  });

  describe('when the fill closes a live entry on a symbol where another open entry keeps its own protection orders', () => {
    it('cancels the take profit algo order when the stop loss fills on a row that stores algo ids without the algo order kind', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { stopLossAlgoId: TRIGGERED_ALGO_ID, takeProfitAlgoId: placeOnExchange('TAKE_PROFIT_MARKET') });
      expect([entry.stopLossIsAlgo, entry.takeProfitIsAlgo]).toEqual([false, false]);

      await exitFillOf(entry, 'stopLoss');

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('cancels the stop loss algo order when the take profit fills on a row that stores algo ids without the algo order kind', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { stopLossAlgoId: placeOnExchange('STOP_MARKET'), takeProfitAlgoId: TRIGGERED_ALGO_ID });
      expect([entry.stopLossIsAlgo, entry.takeProfitIsAlgo]).toEqual([false, false]);

      await exitFillOf(entry, 'takeProfit');

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('cancels the take profit algo order of a row that stores the algo order kind', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, {
        stopLossAlgoId: TRIGGERED_ALGO_ID,
        stopLossIsAlgo: true,
        takeProfitAlgoId: placeOnExchange('TAKE_PROFIT_MARKET'),
        takeProfitIsAlgo: true,
      });

      await exitFillOf(entry, 'stopLoss');

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('cancels a stop loss stored as a regular order id through the regular order cancel', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { stopLossOrderId: api.placeRegularOrder(), takeProfitOrderId: FILLED_REGULAR_ORDER_ID });

      await exitFillOf(entry, 'takeProfit');

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('asks the exchange only once to cancel a filled order it no longer knows', async () => {
      const { owner } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { stopLossOrderId: api.placeRegularOrder(), takeProfitOrderId: FILLED_REGULAR_ORDER_ID });

      await exitFillOf(entry, 'takeProfit');

      expect(api.cancelRequestsFor(FILLED_REGULAR_ORDER_ID)).toEqual([FILLED_REGULAR_ORDER_ID]);
      expect(exchange.openRegularOrderIds()).toEqual([]);
    });

    it('cancels the stop loss and the take profit when a regular fill closes the entry in profit', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntryWithBothOrdersOnExchange(owner);

      await exitFill(entry, { attributedTo: 'takeProfit', price: PRICE_IN_PROFIT, quantity: QUANTITY });

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('cancels the stop loss and the take profit when a regular fill closes the entry at a loss', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntryWithBothOrdersOnExchange(owner);

      await exitFill(entry, { attributedTo: 'stopLoss', price: PRICE_AT_A_LOSS, quantity: QUANTITY });

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('cancels the stop loss and the take profit when a liquidation closes the entry', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntryWithBothOrdersOnExchange(owner);

      await exitFill(entry, { attributedTo: 'stopLoss', price: PRICE_AT_A_LOSS, quantity: QUANTITY, isLiquidation: true });

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('cancels both orders of a leg that stores an algo id and a regular order id', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, {
        stopLossAlgoId: placeOnExchange('STOP_MARKET'),
        stopLossOrderId: api.placeRegularOrder(),
        takeProfitAlgoId: TRIGGERED_ALGO_ID,
      });

      await exitFillOf(entry, 'takeProfit');

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });

    it('cancels the order still stored on the row when the fill comes from an algo order that already triggered', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { takeProfitAlgoId: placeOnExchange('TAKE_PROFIT_MARKET'), exitReason: 'STOP_LOSS' });

      await exitFill(entry, { attributedTo: 'algoTrigger', price: STOP_PRICE, quantity: QUANTITY });

      expectOnlyTheOrdersOfTheOtherEntry(otherEntryOrders);
    });
  });

  describe.each([
    { rowKind: 'a row that stores algo ids without the algo order kind', storesAlgoKind: false },
    { rowKind: 'a row that stores the algo order kind', storesAlgoKind: true },
  ])('when the fill closes only part of a live entry on $rowKind', ({ storesAlgoKind }) => {
    const openProtectedLiveEntry = async () => {
      const owner = await openLiveWallet();
      const orders = placeBothOnExchange();
      const entry = await openEntry(owner, {
        stopLossAlgoId: orders.stopLoss,
        stopLossIsAlgo: storesAlgoKind,
        takeProfitAlgoId: orders.takeProfit,
        takeProfitIsAlgo: storesAlgoKind,
      });
      return { entry, orders };
    };

    const expectBothLegsUntouchedAndTheirResizeHandedOver = async (entry: TradeExecution, orders: ProtectionOrders) => {
      expect(openAlgoIds('STOP_MARKET')).toEqual([orders.stopLoss]);
      expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([orders.takeProfit]);
      expect(api.cancelRequestsReceived()).toEqual([]);
      expect(resizeOfBothLegs.mock.calls).toEqual([[entry.id, entry.walletId, SYMBOL]]);
      const stored = await readExecution(entry.id);
      expect([stored.status, parseFloat(stored.quantity)]).toEqual(['open', parseFloat(HALF_QUANTITY)]);
    };

    it('keeps the stop loss and the take profit on the exchange after a partial close in profit', async () => {
      const { entry, orders } = await openProtectedLiveEntry();

      await partialCloseOf(entry, 'inProfit');

      await expectBothLegsUntouchedAndTheirResizeHandedOver(entry, orders);
    });

    it('keeps the stop loss and the take profit on the exchange after a partial close at a loss', async () => {
      const { entry, orders } = await openProtectedLiveEntry();

      await partialCloseOf(entry, 'atALoss');

      await expectBothLegsUntouchedAndTheirResizeHandedOver(entry, orders);
    });
  });

  it('sends nothing to the exchange for a paper entry, whose wallet the user stream never connects', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'paper' });
    const orderSharingTheStoredId = placeOnExchange('TAKE_PROFIT_MARKET');
    const entry = await openEntry({ userId: user.id, walletId: wallet.id }, { stopLossAlgoId: TRIGGERED_ALGO_ID, takeProfitAlgoId: orderSharingTheStoredId });

    await exitFill(entry, { attributedTo: 'stopLoss', price: STOP_PRICE, quantity: QUANTITY, reportedSizeLeft: 0 });

    expect((await readExecution(entry.id)).status).toBe('closed');
    expect(exchange.openCountAfterEachRequest('TAKE_PROFIT_MARKET')).toEqual([]);
    expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([orderSharingTheStoredId]);
  });
});
