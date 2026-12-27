import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import type { MockInstance } from 'vitest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const HALF_QUANTITY = '0.005';
const FLAT = '0';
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
type ExitFill = { closedBy: ProtectionLeg; price: string; quantity: string };
type ProtectionOrderType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
type ProtectionLinks = Pick<
  TradeExecution,
  'stopLossAlgoId' | 'stopLossOrderId' | 'stopLossIsAlgo' | 'takeProfitAlgoId' | 'takeProfitOrderId' | 'takeProfitIsAlgo'
>;
type EntryOwner = { userId: string; walletId: string };

const exchange = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: async () => ({ fetched: 0, inserted: 0, linked: 0 }),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { handleExitFill } from '../../services/user-stream/handle-exit-fill';

let quantityOnExchangeAfterTheFill = FLAT;

const positionOnExchange = () => ({
  symbol: SYMBOL,
  positionSide: 'BOTH',
  positionAmt: quantityOnExchangeAfterTheFill,
  entryPrice: ENTRY_PRICE,
  breakEvenPrice: ENTRY_PRICE,
  markPrice: ENTRY_PRICE,
  unRealizedProfit: '0',
  liquidationPrice: '0',
  isolatedMargin: '0',
  notional: '0',
  isolatedWallet: '0',
  updateTime: 0,
});

const streamApiOverTheExchange = {
  cancelAlgoOrder: ({ algoId }: { algoId: number }) => exchange.client.cancelAlgoOrder(String(algoId)),
  cancelOrder: ({ symbol, orderId }: { symbol: string; orderId: number }) => exchange.client.cancelOrder(symbol, String(orderId)),
  getPositionsV3: async () => [positionOnExchange()],
  getFuturesSymbolConfig: async () => [{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }],
  getAccountInformationV3: async () => ({ positions: [] }),
} as unknown as USDMClient;

const placeOnExchange = (type: ProtectionOrderType) =>
  exchange.placeAlgoOrder({
    symbol: SYMBOL,
    side: 'SELL',
    type,
    triggerPrice: type === 'STOP_MARKET' ? STOP_PRICE : TARGET_PRICE,
    quantity: QUANTITY,
    reduceOnly: true,
  });

const openAlgoIds = (type: ProtectionOrderType): string[] => exchange.openAlgoOrders(type).map((order) => order.algoId);

const openEntry = async (owner: EntryOwner, links: Partial<ProtectionLinks>): Promise<TradeExecution> => {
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
    await handleExitFill(
      stream,
      entry.walletId,
      entry,
      SYMBOL,
      EXIT_ORDER_ID,
      fill.price,
      fill.price,
      fill.quantity,
      EXIT_FEE,
      fill.closedBy === 'stopLoss',
      fill.closedBy === 'takeProfit',
      false,
    );
    await Promise.all(postCloseWork.flatMap((work) => work.mock.results.map((result): unknown => result.value)));
  };

  const exitFillOf = (entry: TradeExecution, filledLeg: ProtectionLeg): Promise<void> =>
    exitFill(entry, { closedBy: filledLeg, price: filledLeg === 'stopLoss' ? STOP_PRICE : TARGET_PRICE, quantity: QUANTITY });

  const partialCloseOf = (entry: TradeExecution, outcome: 'inProfit' | 'atALoss'): Promise<void> => {
    quantityOnExchangeAfterTheFill = HALF_QUANTITY;
    return exitFill(entry, {
      closedBy: outcome === 'inProfit' ? 'takeProfit' : 'stopLoss',
      price: outcome === 'inProfit' ? PRICE_IN_PROFIT : PRICE_AT_A_LOSS,
      quantity: HALF_QUANTITY,
    });
  };

  const openLiveWallet = async (): Promise<EntryOwner> => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: streamApiOverTheExchange,
    });
    return { userId: user.id, walletId: wallet.id };
  };

  const openLiveSymbolSharedWithAnotherEntry = async () => {
    const owner = await openLiveWallet();
    const otherEntryOrders = { stopLoss: placeOnExchange('STOP_MARKET').algoId, takeProfit: placeOnExchange('TAKE_PROFIT_MARKET').algoId };
    await openEntry(owner, {
      stopLossAlgoId: otherEntryOrders.stopLoss,
      stopLossIsAlgo: true,
      takeProfitAlgoId: otherEntryOrders.takeProfit,
      takeProfitIsAlgo: true,
    });
    quantityOnExchangeAfterTheFill = QUANTITY;
    return { owner, otherEntryOrders };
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
    quantityOnExchangeAfterTheFill = FLAT;
    stream = new BinanceFuturesUserStreamService();
    postCloseWork = [vi.spyOn(stream, 'cancelPendingEntryOrders'), vi.spyOn(stream, 'closeResidualPosition')];
    resizeOfBothLegs = vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => undefined);
  });

  afterEach(() => {
    stream.stop();
  });

  describe('on a live symbol where another open entry keeps its own protection orders', () => {
    it('cancels the take profit algo order when the stop loss fills on a row that stores algo ids without the algo order kind', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { stopLossAlgoId: TRIGGERED_ALGO_ID, takeProfitAlgoId: placeOnExchange('TAKE_PROFIT_MARKET').algoId });
      expect([entry.stopLossIsAlgo, entry.takeProfitIsAlgo]).toEqual([false, false]);

      await exitFillOf(entry, 'stopLoss');

      await vi.waitFor(() => expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([otherEntryOrders.takeProfit]));
      expect(openAlgoIds('STOP_MARKET')).toEqual([otherEntryOrders.stopLoss]);
    });

    it('cancels the stop loss algo order when the take profit fills on a row that stores algo ids without the algo order kind', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { stopLossAlgoId: placeOnExchange('STOP_MARKET').algoId, takeProfitAlgoId: TRIGGERED_ALGO_ID });
      expect([entry.stopLossIsAlgo, entry.takeProfitIsAlgo]).toEqual([false, false]);

      await exitFillOf(entry, 'takeProfit');

      await vi.waitFor(() => expect(openAlgoIds('STOP_MARKET')).toEqual([otherEntryOrders.stopLoss]));
      expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([otherEntryOrders.takeProfit]);
    });

    it('cancels the take profit algo order of a row that stores the algo order kind', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, {
        stopLossAlgoId: TRIGGERED_ALGO_ID,
        stopLossIsAlgo: true,
        takeProfitAlgoId: placeOnExchange('TAKE_PROFIT_MARKET').algoId,
        takeProfitIsAlgo: true,
      });

      await exitFillOf(entry, 'stopLoss');

      await vi.waitFor(() => expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([otherEntryOrders.takeProfit]));
      expect(openAlgoIds('STOP_MARKET')).toEqual([otherEntryOrders.stopLoss]);
    });

    it('cancels a stop loss stored as a regular order id through the regular order cancel', async () => {
      const { owner, otherEntryOrders } = await openLiveSymbolSharedWithAnotherEntry();
      const entry = await openEntry(owner, { stopLossOrderId: exchange.placeRegularOrder(), takeProfitOrderId: FILLED_REGULAR_ORDER_ID });

      await exitFillOf(entry, 'takeProfit');

      await vi.waitFor(() => expect(exchange.openRegularOrderIds()).toEqual([]));
      expect(openAlgoIds('STOP_MARKET')).toEqual([otherEntryOrders.stopLoss]);
      expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([otherEntryOrders.takeProfit]);
    });
  });

  describe.each([
    { rowKind: 'a row that stores algo ids without the algo order kind', storesAlgoKind: false },
    { rowKind: 'a row that stores the algo order kind', storesAlgoKind: true },
  ])('when the fill closes only part of a live entry on $rowKind', ({ storesAlgoKind }) => {
    const openProtectedLiveEntry = async () => {
      const owner = await openLiveWallet();
      const orders = { stopLoss: placeOnExchange('STOP_MARKET').algoId, takeProfit: placeOnExchange('TAKE_PROFIT_MARKET').algoId };
      const entry = await openEntry(owner, {
        stopLossAlgoId: orders.stopLoss,
        stopLossIsAlgo: storesAlgoKind,
        takeProfitAlgoId: orders.takeProfit,
        takeProfitIsAlgo: storesAlgoKind,
      });
      return { entry, orders };
    };

    const expectBothLegsUntouchedAndTheirResizeHandedOver = async (entry: TradeExecution, orders: { stopLoss: string; takeProfit: string }) => {
      expect(openAlgoIds('STOP_MARKET')).toEqual([orders.stopLoss]);
      expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([orders.takeProfit]);
      expect(exchange.openCountAfterEachRequest('STOP_MARKET')).toEqual([]);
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
    const orderSharingTheStoredId = placeOnExchange('TAKE_PROFIT_MARKET').algoId;
    const entry = await openEntry({ userId: user.id, walletId: wallet.id }, { stopLossAlgoId: TRIGGERED_ALGO_ID, takeProfitAlgoId: orderSharingTheStoredId });

    await exitFillOf(entry, 'stopLoss');

    expect((await readExecution(entry.id)).status).toBe('closed');
    expect(exchange.openCountAfterEachRequest('TAKE_PROFIT_MARKET')).toEqual([]);
    expect(openAlgoIds('TAKE_PROFIT_MARKET')).toEqual([orderSharingTheStoredId]);
  });
});
