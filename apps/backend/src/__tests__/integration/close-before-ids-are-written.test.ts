import type { WebsocketClient } from 'binance';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const STOP = '95';
const TARGET = '120';
const SIZE_BEFORE_ADD = '0.003';
const SIZE_AFTER_ADD = '0.005';
const FILL_TIME = 1_782_000_000_000;
const EXIT_ORDER_ID = 912_345_670_003;

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: async () => ({ fetched: 0, inserted: 0, linked: 0 }),
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { PROTECTION_RETRY_DELAYS_MS } from '../../services/protection/protection-retry';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

type ProtectionType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';

const place = (type: ProtectionType, triggerPrice: string): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity: SIZE_BEFORE_ADD, reduceOnly: true });

const algoIdsOnExchange = (): string[] =>
  (['STOP_MARKET', 'TAKE_PROFIT_MARKET'] as const).flatMap((type) => exchange.openAlgoOrders(type).map((order) => order.algoId));

const refuseWritesToExecutions = async (): Promise<void> => {
  const database = getTestDatabase();
  await database.execute(sql`CREATE OR REPLACE FUNCTION refuse_execution_write() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'write refused'; END; $$ LANGUAGE plpgsql`);
  await database.execute(sql`CREATE OR REPLACE TRIGGER refuse_execution_write BEFORE UPDATE ON trade_executions FOR EACH STATEMENT EXECUTE FUNCTION refuse_execution_write()`);
};

const acceptWritesToExecutions = () => getTestDatabase().execute(sql`DROP TRIGGER IF EXISTS refuse_execution_write ON trade_executions`);

const readRow = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  return row;
};

const fillOf = (algoId: string, price: string): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: FILL_TIME,
  T: FILL_TIME,
  o: {
    s: SYMBOL, c: 'x-app', S: 'SELL', o: 'MARKET', f: 'GTC', q: SIZE_AFTER_ADD, p: '0', ap: price, sp: '0', x: 'TRADE', X: 'FILLED',
    i: EXIT_ORDER_ID, l: SIZE_AFTER_ADD, z: SIZE_AFTER_ADD, L: price, n: '0.0001', N: 'USDT', T: FILL_TIME, t: 1, rp: '0.01', ps: 'BOTH',
    st: 'ALGO_CONDITION', si: Number(algoId),
  },
});

describe('a close by a resized stop or target whose id is not written to the execution yet', () => {
  let stream: BinanceFuturesUserStreamService;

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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(async () => {
    vi.clearAllTimers();
    vi.useRealTimers();
    stream.shutdown();
    await acceptWritesToExecutions();
  });

  it.each([
    ['stop', 'STOP_MARKET', STOP],
    ['target', 'TAKE_PROFIT_MARKET', TARGET],
  ] as const)('leaves no order behind when the %s fills, and the late write links nothing to the closed trade', async (_leg, firedType, price) => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
    const oldIds = [place('STOP_MARKET', STOP), place('TAKE_PROFIT_MARKET', TARGET)];
    const [stopLossAlgoId, takeProfitAlgoId] = oldIds;
    const { id } = await createTestTradeExecution({
      userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: SIZE_AFTER_ADD, leverage: 1,
      stopLoss: STOP, takeProfit: TARGET, stopLossAlgoId, takeProfitAlgoId,
    });
    api.leaveOnExchange(SIZE_AFTER_ADD);
    await refuseWritesToExecutions();
    await executeDebouncedSlTpUpdate({ ctx: stream, executionId: id, walletId: wallet.id, symbol: SYMBOL });
    await acceptWritesToExecutions();
    const [fired] = exchange.openAlgoOrders(firedType);
    if (!fired) throw new Error(`No ${firedType} on the exchange after the resize`);
    expect(algoIdsOnExchange()).toHaveLength(2);
    expect(oldIds).not.toContain(fired.algoId);
    expect(await readRow(id)).toMatchObject({ status: 'open', stopLossAlgoId, takeProfitAlgoId });

    await api.fireAlgoOrder(fired.algoId, SIZE_AFTER_ADD);
    api.leaveOnExchange('0');
    await handleOrderUpdate(stream, wallet.id, fillOf(fired.algoId, price));

    await vi.waitFor(() => expect(algoIdsOnExchange()).toEqual([]));
    await vi.advanceTimersByTimeAsync(PROTECTION_RETRY_DELAYS_MS[0]);
    expect(await readRow(id)).toMatchObject({ status: 'closed', stopLossAlgoId: null, takeProfitAlgoId: null });
    expect(api.marketOrdersReceived()).toEqual([]);
  });
});
