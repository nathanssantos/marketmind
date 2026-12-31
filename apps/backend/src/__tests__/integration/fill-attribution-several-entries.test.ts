import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import type { MockInstance } from 'vitest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import { logger } from '../../logging/logger';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const OLDER_ENTRY_PRICE = '100';
const NEWER_ENTRY_PLACEHOLDER_PRICE = '104';
const NEWER_ENTRY_FILL_PRICE = '105';
const CLOSE_PRICE = '110';
const ENTRY_FEE = '0.0004';
const EXIT_FEE = '0.0005';
const REALIZED_PROFIT = '0.1';
const LEVERAGE = 1;
const OLDER_ENTRY_ORDER_ID = 912345670001;
const NEWER_ENTRY_ORDER_ID = 912345670002;
const HAND_PLACED_CLOSE_ORDER_ID = 912345670003;
const EVENT_TIME = 1_782_000_000_000;
const FALLBACK_ATTRIBUTION = 'oldest-open-entry';

type EntryOwner = { userId: string; walletId: string };

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: OLDER_ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: async () => ({ fetched: 0, inserted: 0, linked: 0 }),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const filledOrder = (order: { orderId: number; side: 'BUY' | 'SELL'; price: string; realizedProfit: string; commission: string }): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'client-order-id',
    S: order.side,
    o: 'MARKET',
    f: 'GTC',
    q: QUANTITY,
    p: '0',
    ap: order.price,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: order.orderId,
    l: QUANTITY,
    z: QUANTITY,
    L: order.price,
    n: order.commission,
    N: 'USDT',
    T: EVENT_TIME,
    t: 1,
    rp: order.realizedProfit,
    ps: 'BOTH',
  },
});

const readExecution = async (executionId: string): Promise<TradeExecution> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored;
};

describe('fill on a symbol with several open entries', () => {
  let stream: BinanceFuturesUserStreamService;
  let postCloseWork: MockInstance[];
  let warnings: MockInstance;

  const openLiveWallet = async (): Promise<EntryOwner> => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    return { userId: user.id, walletId: wallet.id };
  };

  const openEntry = async (owner: EntryOwner, entry: { entryOrderId: number; entryPrice: string; openedBeforeNowMs: number }): Promise<TradeExecution> => {
    await createTestOrder({ ...owner, orderId: String(entry.entryOrderId), symbol: SYMBOL, side: 'BUY', price: entry.entryPrice, origQty: QUANTITY, executedQty: QUANTITY });
    const created = await createTestTradeExecution({ ...owner, symbol: SYMBOL, side: 'LONG', entryPrice: entry.entryPrice, quantity: QUANTITY, leverage: LEVERAGE });
    const [opened] = await getTestDatabase()
      .update(tradeExecutions)
      .set({ entryOrderId: String(entry.entryOrderId), entryFee: ENTRY_FEE, openedAt: new Date(Date.now() - entry.openedBeforeNowMs) })
      .where(eq(tradeExecutions.id, created.id))
      .returning();
    if (!opened) throw new Error(`Execution ${created.id} not found`);
    return opened;
  };

  const openOlderAndNewerEntry = async () => {
    const owner = await openLiveWallet();
    const older = await openEntry(owner, { entryOrderId: OLDER_ENTRY_ORDER_ID, entryPrice: OLDER_ENTRY_PRICE, openedBeforeNowMs: TIME_MS.HOUR });
    const newer = await openEntry(owner, { entryOrderId: NEWER_ENTRY_ORDER_ID, entryPrice: NEWER_ENTRY_PLACEHOLDER_PRICE, openedBeforeNowMs: TIME_MS.MINUTE });
    return { owner, older, newer };
  };

  const moveToTheEndOfTheTable = (execution: TradeExecution) =>
    getTestDatabase().update(tradeExecutions).set({ updatedAt: new Date() }).where(eq(tradeExecutions.id, execution.id));

  const settledPostCloseWork = (): Promise<unknown> =>
    Promise.all(postCloseWork.flatMap((work) => work.mock.results.map((result): unknown => result.value)));

  const fallbackAttributionsLogged = (): unknown[] =>
    warnings.mock.calls.map((call) => call[0]).filter((context) => (context as { attribution?: string }).attribution === FALLBACK_ATTRIBUTION);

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
    postCloseWork = [vi.spyOn(stream, 'cancelPendingEntryOrders'), vi.spyOn(stream, 'closeResidualPosition')];
    warnings = vi.spyOn(logger, 'warn');
  });

  afterEach(() => {
    stream.stop();
    warnings.mockRestore();
  });

  it('gives the fill of an entry order to the entry that order opened, not to an older entry', async () => {
    const { older, newer } = await openOlderAndNewerEntry();

    await handleOrderUpdate(stream, older.walletId, filledOrder({ orderId: NEWER_ENTRY_ORDER_ID, side: 'BUY', price: NEWER_ENTRY_FILL_PRICE, realizedProfit: '0', commission: ENTRY_FEE }));

    const [olderAfter, newerAfter] = [await readExecution(older.id), await readExecution(newer.id)];
    expect(parseFloat(newerAfter.entryPrice)).toBe(parseFloat(NEWER_ENTRY_FILL_PRICE));
    expect([parseFloat(olderAfter.entryPrice), parseFloat(olderAfter.quantity), parseFloat(olderAfter.entryFee ?? '0')]).toEqual([
      parseFloat(OLDER_ENTRY_PRICE),
      parseFloat(QUANTITY),
      parseFloat(ENTRY_FEE),
    ]);
    expect(fallbackAttributionsLogged()).toEqual([]);
  });

  it('gives a closing fill that matches no stored order id to the oldest open entry, whatever the row order in the table, and says so in the log', async () => {
    const { older, newer } = await openOlderAndNewerEntry();
    await moveToTheEndOfTheTable(older);
    api.leaveOnExchange(QUANTITY);

    await handleOrderUpdate(stream, older.walletId, filledOrder({ orderId: HAND_PLACED_CLOSE_ORDER_ID, side: 'SELL', price: CLOSE_PRICE, realizedProfit: REALIZED_PROFIT, commission: EXIT_FEE }));
    await settledPostCloseWork();

    expect([(await readExecution(older.id)).status, (await readExecution(newer.id)).status]).toEqual(['closed', 'open']);
    expect(fallbackAttributionsLogged()).toEqual([expect.objectContaining({ executionId: older.id, openEntries: 2 })]);
  });

  it('logs no fallback when the only open entry of the symbol takes the fill', async () => {
    const owner = await openLiveWallet();
    const only = await openEntry(owner, { entryOrderId: OLDER_ENTRY_ORDER_ID, entryPrice: OLDER_ENTRY_PRICE, openedBeforeNowMs: TIME_MS.HOUR });

    await handleOrderUpdate(stream, only.walletId, filledOrder({ orderId: HAND_PLACED_CLOSE_ORDER_ID, side: 'SELL', price: CLOSE_PRICE, realizedProfit: REALIZED_PROFIT, commission: EXIT_FEE }));
    await settledPostCloseWork();

    expect((await readExecution(only.id)).status).toBe('closed');
    expect(fallbackAttributionsLogged()).toEqual([]);
  });
});
