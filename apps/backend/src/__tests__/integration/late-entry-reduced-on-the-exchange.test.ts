import type { PositionSide } from '@marketmind/types';
import type { WebsocketClient } from 'binance';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, wallets, type TradeExecution } from '../../db/schema';
import type { FuturesAccountUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const EXIT_PRICE = '110';
const GAIN_PER_UNIT = 10;
const STOP_PRICE = '95';
const FEE = '0.0001';
const WALLET_BALANCE = '1000';
const FILL_TIME = 1_782_000_000_000;
const ONE_MINUTE_MS = 60_000;
const REDUCING_ORDER_ID = 912_345_670_009;

type UntrackedFillModule = typeof import('../../services/user-stream/handle-untracked-fill');

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });
const race = vi.hoisted(() => ({ entriesArrive: async (): Promise<void> => undefined }));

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

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

vi.mock('../../services/user-stream/handle-untracked-fill', async (importOriginal) => {
  const actual = await importOriginal<UntrackedFillModule>();
  return {
    ...actual,
    handleUntrackedReduceFill: async (...args: Parameters<UntrackedFillModule['handleUntrackedReduceFill']>): Promise<boolean> => {
      await race.entriesArrive();
      return actual.handleUntrackedReduceFill(...args);
    },
  };
});

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { resizeProtection } from '../../services/user-stream/resize-protection';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const fillReport = (filled: string): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: FILL_TIME,
  T: FILL_TIME,
  o: {
    s: SYMBOL, c: 'web_reduction', S: 'SELL', o: 'MARKET', f: 'GTC', q: filled, p: '0', ap: EXIT_PRICE, sp: '0', x: 'TRADE', X: 'FILLED',
    i: REDUCING_ORDER_ID, l: filled, z: filled, L: EXIT_PRICE, n: FEE, N: 'USDT', T: FILL_TIME, t: 1, rp: '0.01', ps: 'BOTH',
  },
});

const accountReport = (positionAmt: string): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: FILL_TIME,
  T: FILL_TIME,
  a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: positionAmt, ep: ENTRY_PRICE, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
});

const stopSizes = (): number[] => exchange.openAlgoOrders('STOP_MARKET').map((order) => parseFloat(String(order.quantity))).sort();

const profitOf = (quantity: number, fees: number): number => Number((GAIN_PER_UNIT * quantity - fees).toFixed(6));

describe('order that reduces a position whose entry the app is still writing', () => {
  let stream: BinanceFuturesUserStreamService;
  let walletId: string;
  let userId: string;
  let resizes: Array<Promise<unknown>>;

  const entryArrives = async (quantity: string, openedAt = FILL_TIME - ONE_MINUTE_MS, side: PositionSide = 'LONG'): Promise<TradeExecution> => {
    const entry = await createTestTradeExecution({
      userId, walletId, symbol: SYMBOL, side, entryPrice: ENTRY_PRICE, quantity, leverage: 1, stopLoss: STOP_PRICE,
      stopLossAlgoId: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity, reduceOnly: true }),
    });
    await getTestDatabase().update(tradeExecutions).set({ openedAt: new Date(openedAt), entryFee: FEE }).where(eq(tradeExecutions.id, entry.id));
    return entry;
  };

  const readEntries = async () => {
    const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId)).orderBy(asc(tradeExecutions.openedAt));
    return rows.map((row) => ({
      status: row.status,
      quantity: parseFloat(row.quantity),
      partialProfit: Number(parseFloat(row.partialClosePnl ?? '0').toFixed(6)),
      profit: row.pnl === null ? null : Number(parseFloat(row.pnl).toFixed(6)),
      exitSource: row.exitSource,
      exitReason: row.exitReason,
    }));
  };

  const readBalance = async (): Promise<number> => {
    const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
    return parseFloat(wallet?.currentBalance ?? '0');
  };

  const settle = async (): Promise<void> => {
    await Promise.all(resizes);
    await Promise.all(vi.mocked(stream.closeResidualPosition).mock.results.map((result) => result.value as Promise<void>));
    await Promise.all(vi.mocked(stream.cancelPendingEntryOrders).mock.results.map((result) => result.value as Promise<void>));
  };

  const reduce = async (filled: string): Promise<void> => {
    await handleOrderUpdate(stream, walletId, fillReport(filled));
    await settle();
  };

  const stillOpen = (quantity: number, partialProfit = 0) => ({ status: 'open', quantity, partialProfit, profit: null, exitSource: null, exitReason: null });

  const closedByTheReduction = (quantity: number, profit: number) => ({
    status: 'closed', quantity, partialProfit: 0, profit, exitSource: 'MANUAL', exitReason: 'REDUCE_ORDER',
  });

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
    resizes = [];
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'closeResidualPosition');
    vi.spyOn(stream, 'cancelPendingEntryOrders');
    vi.spyOn(stream, 'scheduleProtectionResize').mockImplementation((executionId, wallet, symbol) => {
      resizes.push(resizeProtection({ ctx: stream, executionId, walletId: wallet, symbol }));
    });
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret', initialBalance: WALLET_BALANCE });
    userId = user.id;
    walletId = wallet.id;
    stream.connections.set(walletId, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
  });

  afterEach(async () => {
    try {
      await settle();
      expect(api.marketOrdersReceived()).toEqual([]);
    } finally {
      race.entriesArrive = async () => undefined;
      stream.shutdown();
      vi.restoreAllMocks();
    }
  });

  it('keeps the rest open and protected at the size left on the exchange', async () => {
    race.entriesArrive = async () => void (await entryArrives('0.005'));
    api.leaveOnExchange('0.003');

    await reduce('0.002');

    expect(await readEntries()).toEqual([stillOpen(0.003, profitOf(0.002, 0.0001))]);
    expect(stopSizes()).toEqual([0.003]);
  });

  it('keeps the trade open when the account report had already lowered its size', async () => {
    race.entriesArrive = async () => {
      await entryArrives('0.005');
      await handleAccountUpdate(stream, walletId, accountReport('0.003'));
    };
    api.leaveOnExchange('0.003');

    await reduce('0.002');

    expect(await readEntries()).toEqual([stillOpen(0.003, profitOf(0.002, 0.0001))]);
    expect(stopSizes()).toEqual([0.003]);
  });

  it('spreads one reduction over the entries of the side, the oldest first', async () => {
    race.entriesArrive = async () => {
      await entryArrives('0.004', FILL_TIME - ONE_MINUTE_MS);
      await entryArrives('0.002', FILL_TIME - 2 * ONE_MINUTE_MS);
    };
    api.leaveOnExchange('0.003');

    await reduce('0.003');

    expect(await readEntries()).toMatchObject([
      { status: 'closed', quantity: 0.002, exitSource: 'MANUAL', exitReason: 'REDUCE_ORDER' },
      { status: 'open', quantity: 0.003 },
    ]);
    expect(stopSizes()).toEqual([0.003]);
  });

  it('changes nothing when the size left cannot be read', async () => {
    race.entriesArrive = async () => void (await entryArrives('0.005'));
    vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValue(new Error('Exchange did not answer'));

    await reduce('0.005');

    expect(await readEntries()).toEqual([stillOpen(0.005)]);
    expect(stopSizes()).toEqual([0.005]);
  });

  it('closes the trade when nothing is left, although the order was smaller than the stored size', async () => {
    race.entriesArrive = async () => void (await entryArrives('0.005'));
    vi.spyOn(api.apiClient, 'getPositionsV3').mockResolvedValue([]);

    await reduce('0.002');

    expect(await readEntries()).toEqual([closedByTheReduction(0.005, profitOf(0.002, 0.0002))]);
    expect(stopSizes()).toEqual([]);
  });

  it('counts both fees in the profit and leaves the balance to the account report', async () => {
    race.entriesArrive = async () => void (await entryArrives('0.005'));

    await reduce('0.005');

    expect(await readEntries()).toEqual([closedByTheReduction(0.005, profitOf(0.005, 0.0002))]);
    expect(await readBalance()).toBe(parseFloat(WALLET_BALANCE));
    expect(stopSizes()).toEqual([]);
  });

  it('closes the trade with its part of the fee and opens the rest on the other side when the order turned the position', async () => {
    race.entriesArrive = async () => void (await entryArrives('0.005'));
    api.leaveOnExchange('-0.002');

    await reduce('0.007');

    const feeOfTheClosedPart = (0.0001 * 0.005) / 0.007;
    const entries = await readEntries();
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual(closedByTheReduction(0.005, profitOf(0.005, 0.0001 + feeOfTheClosedPart)));
    expect(entries).toContainEqual(stillOpen(0.002));
  });

  it('leaves an entry of the other side alone', async () => {
    race.entriesArrive = async () => void (await entryArrives('0.005', FILL_TIME - ONE_MINUTE_MS, 'SHORT'));

    await reduce('0.005');

    expect(await readEntries()).toEqual([stillOpen(0.005)]);
  });

  it('opens and closes nothing when no entry ever arrives', async () => {
    await reduce('0.005');

    expect(await readEntries()).toEqual([]);
  });
});
