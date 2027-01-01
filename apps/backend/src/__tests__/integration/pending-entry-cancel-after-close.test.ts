import type { WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions, wallets } from '../../db/schema';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import type { UnfilledOrderEnd } from '../helpers/fake-futures-stream-api';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const PART_OF_THE_QUANTITY = '0.004';
const CLOSED_ENTRY_PRICE = '100';
const RESTING_ENTRY_PRICE = '90';
const STOP_PRICE = '85';
const LEVERAGE = 1;
const ENTRY_FEE = '0.0004';
const EVENT_TIME = 1_782_000_000_000;
const EXCHANGE_UNREACHABLE = 'Network timeout';
const PAST_THE_WAIT_FOR_THE_STREAM_MS = 60_000;
const FIRST_RECHECK_MS = 5_000;

type EntryOwner = { userId: string; walletId: string };
type EntryOrderKind = 'LIMIT' | 'STOP_MARKET';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: RESTING_ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
  }),
}));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

import { binanceFuturesUserStreamService, type BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import { withWriteLock } from '../../services/executions/write-op-mutex';

const placeEntryOrder = (kind: EntryOrderKind): string =>
  kind === 'LIMIT'
    ? api.placeRegularOrder()
    : api.placeAlgoOrder({ symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', triggerPrice: RESTING_ENTRY_PRICE, quantity: QUANTITY });

const fillOnExchange = async (kind: EntryOrderKind, orderId: string): Promise<void> => {
  if (kind === 'LIMIT') await api.fillRegularOrder(orderId, QUANTITY);
  else await api.fireAlgoOrder(orderId, QUANTITY);
  api.leaveOnExchange(QUANTITY);
};

const endUnfilledOnExchange = (kind: EntryOrderKind, orderId: string, end: UnfilledOrderEnd): Promise<void> =>
  kind === 'LIMIT' ? api.endRegularOrderUnfilled(orderId, end) : api.endAlgoOrderUnfilled(orderId, end);

const fillReportOf = (entryOrderId: string): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'client-order-id',
    S: 'BUY',
    o: 'LIMIT',
    f: 'GTC',
    q: QUANTITY,
    p: RESTING_ENTRY_PRICE,
    ap: RESTING_ENTRY_PRICE,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: Number(entryOrderId),
    l: QUANTITY,
    z: QUANTITY,
    L: RESTING_ENTRY_PRICE,
    n: ENTRY_FEE,
    N: 'USDT',
    T: EVENT_TIME,
    t: 1,
    rp: '0',
    ps: 'BOTH',
  },
});

const openOrderIdsOnExchange = async (): Promise<string[]> => [
  ...exchange.openRegularOrderIds(),
  ...(await exchange.client.getOpenAlgoOrders(SYMBOL)).map((order) => order.algoId),
];

const openStopsOnExchange = (): string[] => exchange.openAlgoOrders('STOP_MARKET').map((order) => order.algoId);

const readExecution = async (executionId: string): Promise<TradeExecution> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored;
};

const statusOf = async (executionId: string): Promise<TradeExecution['status']> => (await readExecution(executionId)).status;

describe('pending entry of the app when another entry of the symbol closes', () => {
  let stream: BinanceFuturesUserStreamService;

  const liveWalletWithAClosedEntry = async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const owner = { userId: user.id, walletId: wallet.id };
    const closedEntry = await createTestTradeExecution({ ...owner, symbol: SYMBOL, side: 'LONG', entryPrice: CLOSED_ENTRY_PRICE, quantity: QUANTITY, leverage: LEVERAGE });
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed', closedAt: new Date() }).where(eq(tradeExecutions.id, closedEntry.id));
    return { owner, closedEntry };
  };

  const placeRecordedOrder = async (owner: EntryOwner, kind: EntryOrderKind): Promise<string> => {
    const orderId = placeEntryOrder(kind);
    await createTestOrder({ ...owner, orderId, symbol: SYMBOL, side: 'BUY', type: kind, price: RESTING_ENTRY_PRICE, origQty: QUANTITY, executedQty: '0', status: 'NEW' });
    return orderId;
  };

  const recordPendingEntry = async (owner: EntryOwner, kind: EntryOrderKind): Promise<{ pendingEntryId: string; entryOrderId: string }> => {
    const entryOrderId = await placeRecordedOrder(owner, kind);
    const pendingEntryId = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id: pendingEntryId,
      ...owner,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: RESTING_ENTRY_PRICE,
      limitEntryPrice: RESTING_ENTRY_PRICE,
      quantity: QUANTITY,
      entryOrderId,
      entryOrderType: kind,
      stopLoss: STOP_PRICE,
      status: 'pending',
      openedAt: new Date(),
      marketType: 'FUTURES',
      leverage: LEVERAGE,
    });
    return { pendingEntryId, entryOrderId };
  };

  const cancelPendingEntriesAfter = (closedEntry: TradeExecution): Promise<void> =>
    stream.cancelPendingEntryOrders(closedEntry.walletId, SYMBOL, closedEntry.id);

  const cancelPendingEntriesWhileTheFillReachesThePosition = async (closedEntry: TradeExecution, held: string): Promise<void> => {
    api.leaveOnExchange('0');
    const openOrdersRead = api.holdNextOpenOrdersRead();
    const cancelling = cancelPendingEntriesAfter(closedEntry);
    await openOrdersRead.reached;
    api.leaveOnExchange(held);
    openOrdersRead.release();
    await cancelling;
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
    stream = binanceFuturesUserStreamService;
  });

  afterEach(() => {
    stream.stop();
  });

  describe('while the position of the symbol is not known to be fully closed', () => {
    const expectTheEntryStillWorking = async (pendingEntryId: string, entryOrderId: string): Promise<void> => {
      expect(await statusOf(pendingEntryId)).toBe('pending');
      expect(await openOrderIdsOnExchange()).toEqual([entryOrderId]);
      expect(api.cancelRequestsReceived()).toEqual([]);
    };

    it.each<EntryOrderKind>(['LIMIT', 'STOP_MARKET'])('keeps its %s order while another entry of the symbol is open', async (kind) => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      await createTestTradeExecution({ ...owner, symbol: SYMBOL, side: 'LONG', entryPrice: CLOSED_ENTRY_PRICE, quantity: QUANTITY, leverage: LEVERAGE });
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, kind);

      await cancelPendingEntriesAfter(closedEntry);

      await expectTheEntryStillWorking(pendingEntryId, entryOrderId);
    });

    it('keeps its order while the exchange holds a position the app has no open trade for', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
      api.leaveOnExchange(QUANTITY);

      await cancelPendingEntriesAfter(closedEntry);

      await expectTheEntryStillWorking(pendingEntryId, entryOrderId);
    });

    it('keeps its order when the position cannot be read', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
      const positionRead = vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValueOnce(new Error(EXCHANGE_UNREACHABLE));

      await cancelPendingEntriesAfter(closedEntry);
      positionRead.mockRestore();

      await expectTheEntryStillWorking(pendingEntryId, entryOrderId);
    });

    describe('and the exchange still shows the closed position for a moment', () => {
      beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
      afterEach(() => { vi.useRealTimers(); });

      const closeWhileTheExchangeStillShowsThePosition = async () => {
        const { owner, closedEntry } = await liveWalletWithAClosedEntry();
        const entry = await recordPendingEntry(owner, 'LIMIT');
        api.leaveOnExchange(QUANTITY);
        await cancelPendingEntriesAfter(closedEntry);
        await expectTheEntryStillWorking(entry.pendingEntryId, entry.entryOrderId);
        return { owner, ...entry };
      };

      const letTheRecheckRun = async (): Promise<void> => {
        const cancelRun = vi.spyOn(api.apiClient, 'getPositionsV3');
        vi.advanceTimersByTime(FIRST_RECHECK_MS);
        await vi.waitFor(() => expect(cancelRun).toHaveBeenCalled());
        cancelRun.mockRestore();
      };

      it('is cancelled by a later check, once the position is gone', async () => {
        const { pendingEntryId } = await closeWhileTheExchangeStillShowsThePosition();
        api.leaveOnExchange('0');

        await letTheRecheckRun();

        await vi.waitFor(async () => expect(await statusOf(pendingEntryId)).toBe('cancelled'));
        expect(await openOrderIdsOnExchange()).toEqual([]);
      });

      it('leaves alone an entry placed after the close', async () => {
        const { owner, pendingEntryId } = await closeWhileTheExchangeStillShowsThePosition();
        const placedLater = await recordPendingEntry(owner, 'LIMIT');
        api.leaveOnExchange('0');

        await letTheRecheckRun();

        await vi.waitFor(async () => expect(await statusOf(pendingEntryId)).toBe('cancelled'));
        expect(await statusOf(placedLater.pendingEntryId)).toBe('pending');
        expect(await openOrderIdsOnExchange()).toEqual([placedLater.entryOrderId]);
      });
    });

    it('is cancelled by the close of the last open entry, not by the close of the one before it', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const lastOpen = await createTestTradeExecution({ ...owner, symbol: SYMBOL, side: 'LONG', entryPrice: CLOSED_ENTRY_PRICE, quantity: QUANTITY, leverage: LEVERAGE });
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
      await cancelPendingEntriesAfter(closedEntry);
      await expectTheEntryStillWorking(pendingEntryId, entryOrderId);

      await getTestDatabase().update(tradeExecutions).set({ status: 'closed', closedAt: new Date() }).where(eq(tradeExecutions.id, lastOpen.id));
      await cancelPendingEntriesAfter(lastOpen);

      expect(await statusOf(pendingEntryId)).toBe('cancelled');
      expect(await openOrderIdsOnExchange()).toEqual([]);
    });
  });

  describe('whose order filled before the cancel reached the exchange', () => {
    it.each<EntryOrderKind>(['LIMIT', 'STOP_MARKET'])('stays pending for the fill handler when its %s order filled', async (kind) => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, kind);
      await fillOnExchange(kind, entryOrderId);

      await cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, QUANTITY);

      expect(await statusOf(pendingEntryId)).toBe('pending');
    });

    it('is opened, with its stop, by the fill report that arrives after the cancel ran', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
      await fillOnExchange('LIMIT', entryOrderId);

      await cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, QUANTITY);
      await handleOrderUpdate(stream, owner.walletId, fillReportOf(entryOrderId));

      const entry = await readExecution(pendingEntryId);
      expect(entry.status).toBe('open');
      expect(openStopsOnExchange()).toEqual([entry.stopLossAlgoId]);
    });

    it('stays open, with its stop, when the fill handler opened it while the cancel read the open orders', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
      const openOrdersRead = api.holdNextOpenOrdersRead();
      const cancelling = cancelPendingEntriesAfter(closedEntry);
      await openOrdersRead.reached;

      await fillOnExchange('LIMIT', entryOrderId);
      await handleOrderUpdate(stream, owner.walletId, fillReportOf(entryOrderId));
      openOrdersRead.release();
      await cancelling;

      const entry = await readExecution(pendingEntryId);
      expect(entry.status).toBe('open');
      expect(openStopsOnExchange()).toEqual([entry.stopLossAlgoId]);
    });
  });

  it('stays open, with its stop, when it opened while the cancel read the open orders and the rest of its order was still there to cancel', async () => {
    const { owner, closedEntry } = await liveWalletWithAClosedEntry();
    const { pendingEntryId } = await recordPendingEntry(owner, 'LIMIT');
    const stopOrder = api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true });
    await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: stopOrder }).where(eq(tradeExecutions.id, pendingEntryId));
    const openOrdersRead = api.holdNextOpenOrdersRead();
    const cancelling = cancelPendingEntriesAfter(closedEntry);
    await openOrdersRead.reached;

    await getTestDatabase().update(tradeExecutions).set({ status: 'open' }).where(eq(tradeExecutions.id, pendingEntryId));
    openOrdersRead.release();
    await cancelling;

    expect(await statusOf(pendingEntryId)).toBe('open');
    expect(await openOrderIdsOnExchange()).toEqual([stopOrder]);
  });

  it.each<{ kind: EntryOrderKind; end: UnfilledOrderEnd }>([
    { kind: 'LIMIT', end: 'CANCELED' },
    { kind: 'LIMIT', end: 'EXPIRED' },
    { kind: 'STOP_MARKET', end: 'CANCELED' },
    { kind: 'STOP_MARKET', end: 'EXPIRED' },
  ])('is marked cancelled when the exchange reports its $kind order $end with nothing filled', async ({ kind, end }) => {
    const { owner, closedEntry } = await liveWalletWithAClosedEntry();
    const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, kind);
    await endUnfilledOnExchange(kind, entryOrderId, end);

    await cancelPendingEntriesAfter(closedEntry);

    expect(await statusOf(pendingEntryId)).toBe('cancelled');
  });

  describe('whose LIMIT order had a part filled when the exchange accepted the cancel', () => {
    const placeStopFor = (quantity: string): string =>
      api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity, reduceOnly: true });

    const pendingEntryFilledInPart = async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
      api.fillPartOfRegularOrder(entryOrderId, PART_OF_THE_QUANTITY);
      api.leaveOnExchange(PART_OF_THE_QUANTITY);
      return { owner, closedEntry, pendingEntryId, entryOrderId };
    };

    const openEntriesOf = ({ walletId }: EntryOwner): Promise<TradeExecution[]> =>
      getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open')));

    const expectThePartOpenAndProtected = async (owner: EntryOwner, entryOrderId: string): Promise<TradeExecution> => {
      const [part, ...others] = await openEntriesOf(owner);
      expect(others).toEqual([]);
      if (!part) throw new Error('The part filled is not open');
      expect(part.entryOrderId).toBe(entryOrderId);
      expect(parseFloat(part.quantity)).toBe(parseFloat(PART_OF_THE_QUANTITY));
      expect(exchange.openAlgoOrders('STOP_MARKET').map(({ algoId, quantity }) => [algoId, parseFloat(quantity ?? '0')])).toEqual([[part.stopLossAlgoId, parseFloat(PART_OF_THE_QUANTITY)]]);
      return part;
    };

    it('opens the part with its own stop and cancels only the rest', async () => {
      const { owner, closedEntry, pendingEntryId, entryOrderId } = await pendingEntryFilledInPart();

      await cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, PART_OF_THE_QUANTITY);

      await expectThePartOpenAndProtected(owner, entryOrderId);
      expect(await statusOf(pendingEntryId)).toBe('cancelled');
      expect(exchange.openRegularOrderIds()).toEqual([]);
    });

    it('keeps the part and its stop when the cleanup of the closed position runs at the same time', async () => {
      const { owner, closedEntry, entryOrderId } = await pendingEntryFilledInPart();

      await Promise.all([cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, PART_OF_THE_QUANTITY), stream.closeResidualPosition(owner.walletId, SYMBOL, closedEntry.id)]);

      await expectThePartOpenAndProtected(owner, entryOrderId);
    });

    it('keeps the part and its stop when the cleanup read the position before the part showed on the exchange', async () => {
      const { owner, closedEntry, entryOrderId } = await pendingEntryFilledInPart();
      api.leaveOnExchange('0');
      const positionRead = api.holdNextPositionRead();
      const cleaning = stream.closeResidualPosition(owner.walletId, SYMBOL, closedEntry.id);
      await positionRead.reached;

      await cancelPendingEntriesAfter(closedEntry);
      positionRead.release();
      await cleaning;

      await expectThePartOpenAndProtected(owner, entryOrderId);
    });

    it('closes the part at the next position sync when the exchange really holds nothing', async () => {
      const { owner, closedEntry, entryOrderId } = await pendingEntryFilledInPart();
      await cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, PART_OF_THE_QUANTITY);
      api.leaveOnExchange('0');
      await stream.closeResidualPosition(owner.walletId, SYMBOL, closedEntry.id);
      const part = await expectThePartOpenAndProtected(owner, entryOrderId);

      api.recordClosingTrade({ side: 'SELL', price: CLOSED_ENTRY_PRICE, quantity: PART_OF_THE_QUANTITY, realizedPnl: '0.04', commission: ENTRY_FEE });
      const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, owner.walletId));
      if (!wallet) throw new Error('Wallet not found');
      await positionSyncService.syncWallet(wallet);

      expect(await statusOf(part.id)).toBe('closed');
    });

    it('stays pending with its stop when what was executed cannot be read', async () => {
      const { closedEntry, pendingEntryId } = await pendingEntryFilledInPart();
      const stop = placeStopFor(QUANTITY);
      await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: stop }).where(eq(tradeExecutions.id, pendingEntryId));
      api.failOrderLookups(new Error(EXCHANGE_UNREACHABLE));

      await cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, PART_OF_THE_QUANTITY);

      expect(await statusOf(pendingEntryId)).toBe('pending');
      expect(openStopsOnExchange()).toEqual([stop]);
    });

    it('keeps the stop on the exchange when the part takes over the one stored on the pending entry', async () => {
      const { owner, closedEntry, pendingEntryId } = await pendingEntryFilledInPart();
      await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: placeStopFor(QUANTITY) }).where(eq(tradeExecutions.id, pendingEntryId));

      await cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, PART_OF_THE_QUANTITY);

      const [part] = await openEntriesOf(owner);
      expect(openStopsOnExchange()).toContain(part?.stopLossAlgoId);
    });
  });

  describe('whose conditional order triggered before the cancel reached the exchange', () => {
    it.each([QUANTITY, PART_OF_THE_QUANTITY])('is opened at the %s that was executed, with its own stop, when the stream did not report it', async (executed) => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'STOP_MARKET');
      await api.fireAlgoOrder(entryOrderId, executed, Date.now() - PAST_THE_WAIT_FOR_THE_STREAM_MS);

      await cancelPendingEntriesWhileTheFillReachesThePosition(closedEntry, executed);

      const entry = await readExecution(pendingEntryId);
      expect(entry.status).toBe('open');
      expect(parseFloat(entry.quantity)).toBe(parseFloat(executed));
      expect(exchange.openAlgoOrders('STOP_MARKET').map(({ algoId, quantity }) => [algoId, parseFloat(quantity ?? '0')])).toEqual([[entry.stopLossAlgoId, parseFloat(executed)]]);
    });
  });

  describe('that the user is moving to another price', () => {
    const holdOrder = (pendingEntryId: string, entryOrderId: string | null): Promise<unknown> =>
      getTestDatabase().update(tradeExecutions).set({ entryOrderId }).where(eq(tradeExecutions.id, pendingEntryId));

    it.each<EntryOrderKind>(['LIMIT', 'STOP_MARKET'])('stays pending when the row already holds its new %s order', async (kind) => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId } = await recordPendingEntry(owner, kind);
      const openOrdersRead = api.holdNextOpenOrdersRead();
      const cancelling = cancelPendingEntriesAfter(closedEntry);
      await openOrdersRead.reached;

      const newOrderId = await placeRecordedOrder(owner, kind);
      await holdOrder(pendingEntryId, newOrderId);
      openOrdersRead.release();
      await cancelling;

      expect(await statusOf(pendingEntryId)).toBe('pending');
      expect(await openOrderIdsOnExchange()).toEqual([newOrderId]);
    });

    it('stays pending when the row has no order until the new one is placed', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'STOP_MARKET');
      await exchange.client.cancelAlgoOrder(entryOrderId);
      await holdOrder(pendingEntryId, null);

      let cancelling: Promise<void> = Promise.resolve();
      const newOrderId = await withWriteLock(owner.walletId, SYMBOL, async () => {
        const openOrdersRead = api.holdNextOpenOrdersRead();
        cancelling = cancelPendingEntriesAfter(closedEntry);
        await openOrdersRead.reached;
        openOrdersRead.release();
        const placedId = await placeRecordedOrder(owner, 'STOP_MARKET');
        await holdOrder(pendingEntryId, placedId);
        return placedId;
      });
      await cancelling;

      expect(await statusOf(pendingEntryId)).toBe('pending');
      expect(await openOrderIdsOnExchange()).toEqual([newOrderId]);
    });

    it('is cancelled when it has no order and nothing is being placed for it', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'STOP_MARKET');
      await exchange.client.cancelAlgoOrder(entryOrderId);
      await holdOrder(pendingEntryId, null);

      await cancelPendingEntriesAfter(closedEntry);

      expect(await statusOf(pendingEntryId)).toBe('cancelled');
    });
  });

  it('is cancelled together with its stored stop when nothing of its LIMIT order was executed', async () => {
    const { owner, closedEntry } = await liveWalletWithAClosedEntry();
    const { pendingEntryId } = await recordPendingEntry(owner, 'LIMIT');
    const stop = api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true });
    await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: stop }).where(eq(tradeExecutions.id, pendingEntryId));

    await cancelPendingEntriesAfter(closedEntry);

    expect(await statusOf(pendingEntryId)).toBe('cancelled');
    expect(await openOrderIdsOnExchange()).toEqual([]);
  });

  it('stays pending when the exchange reports its LIMIT order cancelled after a part of it filled', async () => {
    const { owner, closedEntry } = await liveWalletWithAClosedEntry();
    const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
    await api.cancelRegularOrderAfterAPartialFill(entryOrderId, PART_OF_THE_QUANTITY);

    await cancelPendingEntriesAfter(closedEntry);

    expect(await statusOf(pendingEntryId)).toBe('pending');
  });

  it.each<EntryOrderKind>(['LIMIT', 'STOP_MARKET'])('stays pending when the exchange cannot say what happened to its %s order', async (kind) => {
    const { owner, closedEntry } = await liveWalletWithAClosedEntry();
    const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, kind);
    await fillOnExchange(kind, entryOrderId);
    api.failOrderLookups(new Error(EXCHANGE_UNREACHABLE));

    await cancelPendingEntriesAfter(closedEntry);

    expect(await statusOf(pendingEntryId)).toBe('pending');
  });

  it.each<EntryOrderKind>(['LIMIT', 'STOP_MARKET'])('stays pending, with its %s order still on the exchange, when the cancel request fails', async (kind) => {
    const { owner, closedEntry } = await liveWalletWithAClosedEntry();
    const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, kind);
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));

    await cancelPendingEntriesAfter(closedEntry);

    expect(await statusOf(pendingEntryId)).toBe('pending');
    expect(await openOrderIdsOnExchange()).toEqual([entryOrderId]);
  });
});
