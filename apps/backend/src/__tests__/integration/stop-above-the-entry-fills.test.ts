import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, wallets, type TradeExecution } from '../../db/schema';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '49293.73';
const STOP_PRICE = '49708';
const FILL_PRICE = '49705';
const TARGET_PRICE = '52000';
const ENTRY_FEE = '0.2465';
const EXIT_FEE = '0.2485';
const REALIZED_PROFIT = '4.1127';
const PROFIT_AFTER_FEES = 3.6177;
const BALANCE_BEFORE = '1000';
const BALANCE_REPORTED = '1003.8642';
const PLACED_ORDER_ID = 912_345_670_003;
const EVENT_TIME = 1_782_000_000_000;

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
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

type AlgoStatus = 'TRIGGERING' | 'TRIGGERED' | 'FINISHED';

const algoReport = (algoId: number, status: AlgoStatus): FuturesAlgoOrderUpdate => ({
  e: 'ALGO_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    caid: 'client-algo-id', aid: algoId, at: 'CONDITIONAL', o: 'STOP_MARKET', s: SYMBOL, S: 'SELL', ps: 'BOTH', f: 'GTC', q: QUANTITY, X: status,
    ai: status === 'TRIGGERING' ? '' : String(PLACED_ORDER_ID), ap: status === 'FINISHED' ? FILL_PRICE : '0', aq: status === 'FINISHED' ? QUANTITY : '0',
    tp: STOP_PRICE, p: '0', wt: 'CONTRACT_PRICE', R: true, cp: false, pP: false,
  },
});

const orderReport = (algoId: number, status: 'NEW' | 'FILLED'): FuturesOrderUpdate => {
  const isFill = status === 'FILLED';
  return {
    e: 'ORDER_TRADE_UPDATE',
    E: EVENT_TIME,
    T: EVENT_TIME,
    o: {
      s: SYMBOL, c: 'client-algo-id', S: 'SELL', o: 'MARKET', f: 'GTC', q: QUANTITY, p: '0', ap: isFill ? FILL_PRICE : '0', sp: '0', x: isFill ? 'TRADE' : 'NEW', X: status,
      i: PLACED_ORDER_ID, l: isFill ? QUANTITY : '0', z: isFill ? QUANTITY : '0', L: isFill ? FILL_PRICE : '0', n: isFill ? EXIT_FEE : '0', N: 'USDT', T: EVENT_TIME, t: 1,
      rp: isFill ? REALIZED_PROFIT : '0', ps: 'BOTH', st: 'ALGO_CONDITION', si: algoId,
    },
  };
};

const FLAT_ACCOUNT_REPORT: FuturesAccountUpdate = {
  e: 'ACCOUNT_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  a: {
    m: 'ORDER',
    B: [{ a: 'USDT', wb: BALANCE_REPORTED, cw: BALANCE_REPORTED, bc: '0' }],
    P: [{ s: SYMBOL, pa: '0', ep: '0', cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }],
  },
};

type Delivery = () => Promise<void>;

const deliveries: Array<[string, (events: Delivery[]) => Promise<void>]> = [
  ['one after the other', async (events) => {
    for (const deliver of events) await deliver();
  }],
  ['without waiting for the one before', async (events) => {
    await Promise.all(events.map((deliver) => deliver()));
  }],
];

describe('stop loss moved above the entry of a LONG', () => {
  let stream: BinanceFuturesUserStreamService;
  let walletId: string;
  let entry: TradeExecution;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'closeResidualPosition');
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    walletId = wallet.id;
    await getTestDatabase().update(wallets).set({ currentBalance: BALANCE_BEFORE, totalWalletBalance: BALANCE_BEFORE }).where(eq(wallets.id, walletId));
    stream.connections.set(walletId, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });

    const place = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string): string =>
      api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity: QUANTITY, reduceOnly: true });
    entry = await createTestTradeExecution({
      userId: user.id, walletId, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, leverage: 1,
      stopLoss: STOP_PRICE, takeProfit: TARGET_PRICE, stopLossAlgoId: place('STOP_MARKET', STOP_PRICE), takeProfitAlgoId: place('TAKE_PROFIT_MARKET', TARGET_PRICE),
    });
    await getTestDatabase().update(tradeExecutions).set({ entryFee: ENTRY_FEE }).where(eq(tradeExecutions.id, entry.id));
  });

  const cleanupEnds = async (): Promise<void> => {
    await Promise.all(vi.mocked(stream.closeResidualPosition).mock.results.map((result) => result.value as Promise<void>));
  };

  afterEach(async () => {
    await cleanupEnds();
    stream.shutdown();
    vi.restoreAllMocks();
  });

  it.each(deliveries)('closes the trade as a stop loss, counts the profit once and cancels the target when the reports come %s', async (_name, deliver) => {
    const algoId = Number(entry.stopLossAlgoId);
    await api.fireAlgoOrder(String(algoId), QUANTITY);
    api.leaveOnExchange('0');

    await deliver([
      () => handleAlgoOrderUpdate(stream, walletId, algoReport(algoId, 'TRIGGERING')),
      () => handleOrderUpdate(stream, walletId, orderReport(algoId, 'NEW')),
      () => handleAccountUpdate(stream, walletId, FLAT_ACCOUNT_REPORT),
      () => handleOrderUpdate(stream, walletId, orderReport(algoId, 'FILLED')),
      () => handleAlgoOrderUpdate(stream, walletId, algoReport(algoId, 'TRIGGERED')),
      () => handleAlgoOrderUpdate(stream, walletId, algoReport(algoId, 'FINISHED')),
    ]);
    await vi.waitFor(() => expect(exchange.openAlgoOrders('TAKE_PROFIT_MARKET')).toEqual([]));
    await cleanupEnds();

    const [closed] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, entry.id));
    expect(closed).toMatchObject({ status: 'closed', exitReason: 'STOP_LOSS' });
    expect(parseFloat(closed?.exitPrice ?? '0')).toBe(parseFloat(FILL_PRICE));
    expect(parseFloat(closed?.pnl ?? '0')).toBeCloseTo(PROFIT_AFTER_FEES, 4);

    const [wallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
    expect(parseFloat(wallet?.currentBalance ?? '0')).toBe(parseFloat(BALANCE_REPORTED));
  });
});
