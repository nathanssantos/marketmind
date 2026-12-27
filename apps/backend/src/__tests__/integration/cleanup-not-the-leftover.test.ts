import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import type { ResidualCloseOptions } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const QUANTITY_THE_EXIT_LEFT = '0.004';
const LESS_THAN_THE_EXIT_LEFT = '0.003';
const SHORT_QUANTITY = '-0.004';
const ENTRY_PRICE = '100';
const STOP_PRICE = '95';
const LEVERAGE = 1;
const FILLED_ENTRY_ORDER_ID = '912345670009';
const EXIT_THAT_FILLED_THE_WHOLE_ENTRY: ResidualCloseOptions = { exitFilledQuantity: 0.01 };
const EXIT_THAT_UNDERFILLED: ResidualCloseOptions = { exitFilledQuantity: 0.006 };

type EntryOwner = { userId: string; walletId: string };
type EntryOrderType = 'LIMIT' | 'STOP_MARKET';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';

const openAlgoOrderIds = async (): Promise<string[]> => (await exchange.client.getOpenAlgoOrders(SYMBOL)).map((order) => order.algoId);

const openOrderIds = async (): Promise<string[]> => [...exchange.openRegularOrderIds(), ...(await openAlgoOrderIds())];

const placeStopOnExchange = (): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true });

describe('market close of what a closed entry left on the exchange', () => {
  let stream: BinanceFuturesUserStreamService;

  const closedLongEntryOnALiveWallet = async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const owner = { userId: user.id, walletId: wallet.id };
    const closedEntry = await createTestTradeExecution({ ...owner, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, leverage: LEVERAGE });
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, closedEntry.id));
    return { owner, closedEntry };
  };

  const cleanUpAfter = (closedEntry: TradeExecution, exit?: ResidualCloseOptions): Promise<void> =>
    stream.closeResidualPosition(closedEntry.walletId, SYMBOL, closedEntry.id, exit);

  const openANewProtectedEntry = async (owner: EntryOwner): Promise<string> => {
    const stopOrder = placeStopOnExchange();
    await createTestTradeExecution({ ...owner, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, stopLoss: STOP_PRICE, stopLossAlgoId: stopOrder, leverage: LEVERAGE });
    api.leaveOnExchange(QUANTITY);
    return stopOrder;
  };

  const fillAnEntryStillPendingInTheApp = async (owner: EntryOwner, entryOrderType: EntryOrderType): Promise<{ pendingEntryId: string; stopOrder: string }> => {
    await createTestOrder({ ...owner, orderId: FILLED_ENTRY_ORDER_ID, symbol: SYMBOL, side: 'BUY', type: entryOrderType, price: ENTRY_PRICE, origQty: QUANTITY_THE_EXIT_LEFT, executedQty: QUANTITY_THE_EXIT_LEFT, status: 'FILLED' });
    const pendingEntryId = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id: pendingEntryId,
      ...owner,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      limitEntryPrice: ENTRY_PRICE,
      quantity: QUANTITY_THE_EXIT_LEFT,
      entryOrderId: FILLED_ENTRY_ORDER_ID,
      entryOrderType,
      stopLoss: STOP_PRICE,
      status: 'pending',
      openedAt: new Date(),
      marketType: 'FUTURES',
      leverage: LEVERAGE,
    });
    api.leaveOnExchange(QUANTITY_THE_EXIT_LEFT);
    return { pendingEntryId, stopOrder: placeStopOnExchange() };
  };

  const statusOf = async (executionId: string): Promise<TradeExecution['status'] | undefined> => {
    const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
    return stored?.status;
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
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(() => {
    stream.stop();
  });

  describe('when the exit filled less than the entry', () => {
    it('closes exactly the quantity the exit left', async () => {
      const { closedEntry } = await closedLongEntryOnALiveWallet();
      api.leaveOnExchange(QUANTITY_THE_EXIT_LEFT);

      await cleanUpAfter(closedEntry, EXIT_THAT_UNDERFILLED);

      expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: QUANTITY_THE_EXIT_LEFT, reduceOnly: true }]);
    });

    it('closes only that quantity when the exchange holds more, and cancels no order of the app', async () => {
      const { closedEntry } = await closedLongEntryOnALiveWallet();
      const appOrder = placeStopOnExchange();
      api.leaveOnExchange(QUANTITY);

      await cleanUpAfter(closedEntry, EXIT_THAT_UNDERFILLED);

      expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: QUANTITY_THE_EXIT_LEFT, reduceOnly: true }]);
      expect(await openAlgoOrderIds()).toEqual([appOrder]);
    });

    it('closes no more than the exchange holds on that side', async () => {
      const { closedEntry } = await closedLongEntryOnALiveWallet();
      api.leaveOnExchange(LESS_THAN_THE_EXIT_LEFT);

      await cleanUpAfter(closedEntry, EXIT_THAT_UNDERFILLED);

      expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: LESS_THAN_THE_EXIT_LEFT, reduceOnly: true }]);
    });

    it('sends no market order for a position on the other side', async () => {
      const { closedEntry } = await closedLongEntryOnALiveWallet();
      api.leaveOnExchange(SHORT_QUANTITY);

      await cleanUpAfter(closedEntry, EXIT_THAT_UNDERFILLED);

      expect(api.marketOrdersReceived()).toEqual([]);
    });

    it('sends no market order for an entry that opened while the cleanup read the position', async () => {
      const { owner, closedEntry } = await closedLongEntryOnALiveWallet();
      const positionRead = api.holdNextPositionRead();
      const cleanup = cleanUpAfter(closedEntry, EXIT_THAT_UNDERFILLED);
      await positionRead.reached;

      const stopOrder = await openANewProtectedEntry(owner);
      positionRead.release();
      await cleanup;

      expect(api.marketOrdersReceived()).toEqual([]);
      expect(await openAlgoOrderIds()).toEqual([stopOrder]);
    });
  });

  describe('when the exit filled the whole entry', () => {
    it.each<{ shape: string; entryOrderType: EntryOrderType }>([
      { shape: 'a LIMIT entry that filled and is still being activated', entryOrderType: 'LIMIT' },
      { shape: 'a conditional entry that filled before its triggered report', entryOrderType: 'STOP_MARKET' },
    ])('sends no market order and cancels nothing for the position of $shape', async ({ entryOrderType }) => {
      const { owner, closedEntry } = await closedLongEntryOnALiveWallet();
      const { pendingEntryId, stopOrder } = await fillAnEntryStillPendingInTheApp(owner, entryOrderType);

      await cleanUpAfter(closedEntry, EXIT_THAT_FILLED_THE_WHOLE_ENTRY);

      expect(api.marketOrdersReceived()).toEqual([]);
      expect(await openAlgoOrderIds()).toEqual([stopOrder]);
      expect(await statusOf(pendingEntryId)).toBe('pending');
    });

    it('sends no market order and cancels nothing for a smaller position opened by hand on the same side', async () => {
      const { closedEntry } = await closedLongEntryOnALiveWallet();
      const appOrder = placeStopOnExchange();
      api.leaveOnExchange(QUANTITY_THE_EXIT_LEFT);

      await cleanUpAfter(closedEntry, EXIT_THAT_FILLED_THE_WHOLE_ENTRY);

      expect(api.marketOrdersReceived()).toEqual([]);
      expect(await openAlgoOrderIds()).toEqual([appOrder]);
    });

    it('cancels no order of the app, stored on an entry or not, when an entry opened while the cleanup read the open orders', async () => {
      const { owner, closedEntry } = await closedLongEntryOnALiveWallet();
      const openOrdersRead = api.holdNextOpenOrdersRead();
      const cleanup = cleanUpAfter(closedEntry, EXIT_THAT_FILLED_THE_WHOLE_ENTRY);
      await openOrdersRead.reached;

      const stopOrder = await openANewProtectedEntry(owner);
      const ticketReduceOrder = api.placeRegularOrder({ reduceOnly: true });
      openOrdersRead.release();
      await cleanup;

      expect(api.marketOrdersReceived()).toEqual([]);
      expect(await openOrderIds()).toEqual([ticketReduceOrder, stopOrder]);
    });
  });

  it('sends no market order and cancels nothing when nothing is known about the exit', async () => {
    const { closedEntry } = await closedLongEntryOnALiveWallet();
    const appOrder = placeStopOnExchange();
    api.leaveOnExchange(QUANTITY_THE_EXIT_LEFT);

    await cleanUpAfter(closedEntry);

    expect(api.marketOrdersReceived()).toEqual([]);
    expect(await openAlgoOrderIds()).toEqual([appOrder]);
  });
});
