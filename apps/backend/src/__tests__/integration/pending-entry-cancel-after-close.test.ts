import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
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

type EntryOwner = { userId: string; walletId: string };
type EntryOrderKind = 'LIMIT' | 'STOP_MARKET';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: RESTING_ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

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
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, closedEntry.id));
    return { owner, closedEntry };
  };

  const recordPendingEntry = async (owner: EntryOwner, kind: EntryOrderKind): Promise<{ pendingEntryId: string; entryOrderId: string }> => {
    const entryOrderId = placeEntryOrder(kind);
    await createTestOrder({ ...owner, orderId: entryOrderId, symbol: SYMBOL, side: 'BUY', type: kind, price: RESTING_ENTRY_PRICE, origQty: QUANTITY, executedQty: '0', status: 'NEW' });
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

  describe('whose order filled before the cancel reached the exchange', () => {
    it.each<EntryOrderKind>(['LIMIT', 'STOP_MARKET'])('stays pending for the fill handler when its %s order filled', async (kind) => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, kind);
      await fillOnExchange(kind, entryOrderId);

      await cancelPendingEntriesAfter(closedEntry);

      expect(await statusOf(pendingEntryId)).toBe('pending');
    });

    it('is opened, with its stop, by the fill report that arrives after the cancel ran', async () => {
      const { owner, closedEntry } = await liveWalletWithAClosedEntry();
      const { pendingEntryId, entryOrderId } = await recordPendingEntry(owner, 'LIMIT');
      await fillOnExchange('LIMIT', entryOrderId);

      await cancelPendingEntriesAfter(closedEntry);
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
