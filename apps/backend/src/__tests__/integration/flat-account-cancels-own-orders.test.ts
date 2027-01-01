import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import type { FuturesAccountUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const QUANTITY = '0.003';
const REPORT_TIME = 1_782_000_000_000;
const AFTER_THE_GRACE = { timeout: 8000, interval: 50 };

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';

const FLAT_REPORT: FuturesAccountUpdate = {
  e: 'ACCOUNT_UPDATE',
  E: REPORT_TIME,
  T: REPORT_TIME,
  a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: '0', ep: '0', cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
};

const placeStop = () => api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true });
const placeTarget = () => api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: TARGET_PRICE, quantity: QUANTITY, reduceOnly: true });
const ordersOnTheBook = (): string[] => [...exchange.openAlgoOrders('STOP_MARKET'), ...exchange.openAlgoOrders('TAKE_PROFIT_MARKET')].map((order) => order.algoId);

describe('position closed on the exchange without any fill report', () => {
  let stream: BinanceFuturesUserStreamService;
  let walletId: string;
  let userId: string;

  const openEntry = (): Promise<TradeExecution> =>
    createTestTradeExecution({
      userId, walletId, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, leverage: 1,
      stopLoss: STOP_PRICE, takeProfit: TARGET_PRICE, stopLossAlgoId: placeStop(), takeProfitAlgoId: placeTarget(),
    });

  const statusOf = async (entry: TradeExecution): Promise<string | null | undefined> => {
    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, entry.id));
    return row?.status;
  };

  const untilClosed = (entry: TradeExecution): Promise<void> =>
    vi.waitFor(async () => expect(await statusOf(entry)).toBe('closed'), AFTER_THE_GRACE);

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
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    userId = user.id;
    walletId = wallet.id;
    stream.connections.set(walletId, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
  });

  afterEach(() => {
    stream.shutdown();
  });

  it('takes the stop and the target of the entry off the exchange, only after the trade is closed', async () => {
    const entry = await openEntry();

    await handleAccountUpdate(stream, walletId, FLAT_REPORT);
    expect(await statusOf(entry)).toBe('open');
    expect(ordersOnTheBook()).toHaveLength(2);

    await untilClosed(entry);
    await vi.waitFor(() => expect(ordersOnTheBook()).toEqual([]));
  });

  it('cancels the stop that replaced the first one while the close was waited for', async () => {
    const entry = await openEntry();
    await handleAccountUpdate(stream, walletId, FLAT_REPORT);
    await exchange.client.cancelAlgoOrder(entry.stopLossAlgoId ?? '');
    await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: placeStop() }).where(eq(tradeExecutions.id, entry.id));

    await untilClosed(entry);
    await vi.waitFor(() => expect(ordersOnTheBook()).toEqual([]));
  });

  it('leaves an entry opened meanwhile and the orders of that entry alone', async () => {
    const closed = await openEntry();
    await handleAccountUpdate(stream, walletId, FLAT_REPORT);
    const newer = await openEntry();

    await untilClosed(closed);
    await vi.waitFor(() => expect(ordersOnTheBook()).toHaveLength(2));

    expect(ordersOnTheBook().sort()).toEqual([newer.stopLossAlgoId, newer.takeProfitAlgoId].sort());
    expect(await statusOf(newer)).toBe('open');
  });

  it('records the exit as unknown only when the exchange shows no closing trade', async () => {
    const entry = await openEntry();

    await handleAccountUpdate(stream, walletId, FLAT_REPORT);
    await untilClosed(entry);

    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, entry.id));
    expect(row).toMatchObject({ exitPrice: null, exitReason: 'EXCHANGE_FLAT' });
    expect(parseFloat(row?.pnl ?? '0')).toBe(0);
  });

  it('closes the trade when the exchange no longer has its orders', async () => {
    const entry = await openEntry();
    for (const orderId of ordersOnTheBook()) await exchange.client.cancelAlgoOrder(orderId);

    await handleAccountUpdate(stream, walletId, FLAT_REPORT);

    await untilClosed(entry);
  });
});
