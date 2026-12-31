import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import type { FuturesAccountUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const ENTRY_PRICE_AFTER_A_PART = '99.5';
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const LEVERAGE = 1;
const EVENT_TIME = 1_782_000_000_000;
const SIZE_BEFORE_THE_ADD = '0.003';
const SIZE_AFTER_THE_FIRST_PART = '0.004';
const SIZE_AFTER_THE_SECOND_PART = '0.006';
const SIZE_AFTER_A_REDUCTION = '0.002';

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';

const accountReportOf = (positionAmt: string, entryPrice = ENTRY_PRICE): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: positionAmt, ep: entryPrice, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
});

const placeProtection = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity: SIZE_BEFORE_THE_ADD, reduceOnly: true });

const openSizes = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'): string[] => exchange.openAlgoOrders(type).map((order) => String(order.quantity));

describe('LIMIT add that fills in parts', () => {
  let stream: BinanceFuturesUserStreamService;

  const openPosition = async (protection: { stopLoss: string; takeProfit: string } | null): Promise<TradeExecution> => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const links = protection
      ? { ...protection, stopLossAlgoId: placeProtection('STOP_MARKET', protection.stopLoss), takeProfitAlgoId: placeProtection('TAKE_PROFIT_MARKET', protection.takeProfit) }
      : {};
    return createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: SIZE_BEFORE_THE_ADD, leverage: LEVERAGE, ...links });
  };

  const openProtectedPosition = (): Promise<TradeExecution> => openPosition({ stopLoss: STOP_PRICE, takeProfit: TARGET_PRICE });

  const runEveryScheduledResizeAtOnce = (): (() => Promise<void>) => {
    const runs: Array<Promise<unknown>> = [];
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId, walletId, symbol) => {
      runs.push(executeDebouncedSlTpUpdate({ ctx: stream, executionId, walletId, symbol }));
    });
    return async () => {
      await Promise.all(runs);
    };
  };

  const readPosition = async (id: string): Promise<TradeExecution> => {
    const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
    if (!stored) throw new Error(`Execution ${id} not found`);
    return stored;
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
    stream.shutdown();
    vi.restoreAllMocks();
  });

  it('grows the stop and the target to the size of the position at each part', async () => {
    const position = await openProtectedPosition();
    const resizesDone = runEveryScheduledResizeAtOnce();

    await handleAccountUpdate(stream, position.walletId, accountReportOf(SIZE_AFTER_THE_FIRST_PART));
    await resizesDone();
    expect([openSizes('STOP_MARKET'), openSizes('TAKE_PROFIT_MARKET')]).toEqual([[SIZE_AFTER_THE_FIRST_PART], [SIZE_AFTER_THE_FIRST_PART]]);

    await handleAccountUpdate(stream, position.walletId, accountReportOf(SIZE_AFTER_THE_SECOND_PART));
    await resizesDone();
    expect([openSizes('STOP_MARKET'), openSizes('TAKE_PROFIT_MARKET')]).toEqual([[SIZE_AFTER_THE_SECOND_PART], [SIZE_AFTER_THE_SECOND_PART]]);

    const stored = await readPosition(position.id);
    expect(stored.stopLossAlgoId).toBe(exchange.openAlgoOrders('STOP_MARKET')[0]?.algoId);
  });

  it('resizes through the short wait of a size increase', async () => {
    const position = await openProtectedPosition();

    await handleAccountUpdate(stream, position.walletId, accountReportOf(SIZE_AFTER_THE_FIRST_PART));

    await vi.waitFor(() => expect(openSizes('STOP_MARKET')).toEqual([SIZE_AFTER_THE_FIRST_PART]), { timeout: 2000 });
  });

  it.each([
    { change: 'the position got smaller', report: accountReportOf(SIZE_AFTER_A_REDUCTION) },
    { change: 'only the average price changed', report: accountReportOf(SIZE_BEFORE_THE_ADD, ENTRY_PRICE_AFTER_A_PART) },
  ])('schedules no resize when $change', async ({ report }) => {
    const position = await openProtectedPosition();
    const schedule = vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate');

    await handleAccountUpdate(stream, position.walletId, report);

    expect(schedule).not.toHaveBeenCalled();
    expect(openSizes('STOP_MARKET')).toEqual([SIZE_BEFORE_THE_ADD]);
  });

  it('places nothing for a position without a stop or a target', async () => {
    const position = await openPosition(null);
    const resizesDone = runEveryScheduledResizeAtOnce();

    await handleAccountUpdate(stream, position.walletId, accountReportOf(SIZE_AFTER_THE_FIRST_PART));
    await resizesDone();

    expect(parseFloat((await readPosition(position.id)).quantity)).toBe(parseFloat(SIZE_AFTER_THE_FIRST_PART));
    expect([openSizes('STOP_MARKET'), openSizes('TAKE_PROFIT_MARKET')]).toEqual([[], []]);
  });
});
