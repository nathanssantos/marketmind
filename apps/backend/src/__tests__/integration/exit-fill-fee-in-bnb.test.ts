import type { WebsocketClient } from 'binance';
import { calculateTotalFees } from '@marketmind/types';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { forgetCommissionPrices } from '../../services/wallets/commission-in-quote-asset';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const EXIT_PRICE = '110';
const QUANTITY = 1;
const GROSS_PROFIT = 10;
const FILL_TIME = 1_782_000_000_000;
const ONE_HOUR_MS = 3_600_000;
const EXIT_ORDER_ID = 912_345_670_003;
const BNB_PRICE_AT_ENTRY = 500;
const BNB_PRICE_AT_EXIT = 600;
const ENTRY_FEE_IN_BNB = 0.0002;
const EXIT_FEE_IN_BNB = 0.0004;
const ENTRY_FEE = 0.1;
const EXIT_FEE = 0.24;
const CENTS = 6;

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

const sent = {
  emitOrderUpdate: vi.fn(),
  emitPositionUpdate: vi.fn(),
  emitPositionClosed: vi.fn(),
  emitRiskAlert: vi.fn(),
  emitNotification: vi.fn(),
  emitTradeNotification: vi.fn(),
};

vi.mock('../../services/websocket', () => ({ getWebSocketService: () => sent }));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

type Kline = [openTime: number, open: string, high: string, low: string, close: string];

const readCandles = vi.fn<(request: { startTime: number }) => Promise<Kline[]>>();
const candleOf = (startTime: number): Kline[] => [[startTime, '1', '1', '1', String(startTime < FILL_TIME - ONE_HOUR_MS / 2 ? BNB_PRICE_AT_ENTRY : BNB_PRICE_AT_EXIT)]];

describe('the fee of an exit fill paid in BNB', () => {
  let stream: BinanceFuturesUserStreamService;
  let walletId: string;
  let userId: string;

  const openEntry = async (columns: Partial<typeof tradeExecutions.$inferInsert> = {}): Promise<TradeExecution> => {
    const stopLossAlgoId = api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: '95', quantity: String(QUANTITY), reduceOnly: true });
    const entry = await createTestTradeExecution({ userId, walletId, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: String(QUANTITY), leverage: 1, stopLoss: '95', stopLossAlgoId });
    await getTestDatabase()
      .update(tradeExecutions)
      .set({ openedAt: new Date(FILL_TIME - ONE_HOUR_MS), entryFee: String(ENTRY_FEE_IN_BNB), commissionAsset: 'BNB', ...columns })
      .where(eq(tradeExecutions.id, entry.id));
    return entry;
  };

  const exitReport = (quantity: string, orderId = EXIT_ORDER_ID): FuturesOrderUpdate => ({
    e: 'ORDER_TRADE_UPDATE',
    E: FILL_TIME,
    T: FILL_TIME,
    o: {
      s: SYMBOL, c: 'x-app', S: 'SELL', o: 'MARKET', f: 'GTC', q: quantity, p: '0', ap: EXIT_PRICE, sp: '0', x: 'TRADE', X: 'FILLED',
      i: orderId, l: quantity, z: quantity, L: EXIT_PRICE, n: String(EXIT_FEE_IN_BNB), N: 'BNB', T: FILL_TIME, t: 1, rp: '1', ps: 'BOTH',
    },
  });

  const reportExit = (quantity: string, left: string, orderId?: number): Promise<void> => {
    api.leaveOnExchange(left);
    return handleOrderUpdate(stream, walletId, exitReport(quantity, orderId));
  };

  const readTrades = () => getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId)).orderBy(asc(tradeExecutions.openedAt));

  const readTrade = async () => (await readTrades())[0]!;

  const expectAmounts = async (amounts: Partial<Record<'pnl' | 'partialClosePnl' | 'entryFee' | 'exitFee' | 'fees', number>>): Promise<void> => {
    const trade = await readTrade();
    for (const [column, amount] of Object.entries(amounts)) {
      expect(parseFloat(trade[column as keyof typeof amounts] ?? 'NaN'), column).toBeCloseTo(amount, CENTS);
    }
  };

  const expectOneCloseAnnounced = (pnl: number): void => {
    expect(sent.emitPositionClosed.mock.calls).toEqual([[walletId, expect.objectContaining({ pnl: expect.closeTo(pnl, CENTS) })]]);
    expect(sent.emitOrderUpdate).toHaveBeenCalledTimes(1);
  };

  const holdThePriceOfBnb = (): { asked: Promise<void>; release: () => void } => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const asked = new Promise<void>((resolve) => {
      readCandles.mockImplementation(async ({ startTime }) => {
        resolve();
        await released;
        return candleOf(startTime);
      });
    });
    return { asked, release };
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
    forgetCommissionPrices();
    for (const emit of Object.values(sent)) emit.mockClear();
    readCandles.mockReset();
    readCandles.mockImplementation(async ({ startTime }) => candleOf(startTime));
    Object.assign(api.apiClient, { getKlines: readCandles });
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => undefined);
    vi.spyOn(stream, 'closeResidualPosition').mockResolvedValue(undefined);
    vi.spyOn(stream, 'cancelPendingEntryOrders').mockResolvedValue(undefined);
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    userId = user.id;
    walletId = wallet.id;
    stream.connections.set(walletId, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
  });

  afterEach(() => {
    stream.shutdown();
    vi.restoreAllMocks();
  });

  it('is taken from the profit in USDT, each side at the price of its own minute', async () => {
    await openEntry();

    await reportExit('1', '0');

    await expectAmounts({ entryFee: ENTRY_FEE, exitFee: EXIT_FEE, fees: ENTRY_FEE + EXIT_FEE, pnl: GROSS_PROFIT - ENTRY_FEE - EXIT_FEE });
    expect(await readTrade()).toMatchObject({ status: 'closed', commissionAsset: 'USDT' });
  });

  it('is left out of the profit, and never counted as USDT, when no price can be read', async () => {
    readCandles.mockRejectedValue(new Error('exchange unavailable'));
    await openEntry();

    await reportExit('1', '0');

    await expectAmounts({ entryFee: 0, exitFee: 0, fees: 0, pnl: GROSS_PROFIT });
    expectOneCloseAnnounced(GROSS_PROFIT);
    expect(await readTrade()).toMatchObject({ status: 'closed', commissionAsset: 'USDT' });
  });

  it('is taken from the profit of a reduction in USDT', async () => {
    await openEntry();

    await reportExit('0.4', '0.6');

    await expectAmounts({ partialClosePnl: 4 - EXIT_FEE, entryFee: ENTRY_FEE_IN_BNB });
    expect(await readTrade()).toMatchObject({ status: 'open', commissionAsset: 'BNB' });
  });

  it('does not delay the new size and the resize of a reduced entry while the price is read', async () => {
    const entry = await openEntry();
    const price = holdThePriceOfBnb();

    const reduction = reportExit('0.4', '0.6');
    await price.asked;
    expect(parseFloat((await readTrade()).quantity)).toBe(0.6);
    expect(vi.mocked(stream.scheduleDebouncedSlTpUpdate).mock.calls).toEqual([[entry.id, walletId, SYMBOL]]);
    price.release();
    await reduction;

    await expectAmounts({ partialClosePnl: 4 - EXIT_FEE });
  });

  it('does not delay the cancel of the stop of a closed trade while the price is read', async () => {
    await openEntry();
    const price = holdThePriceOfBnb();

    const exit = reportExit('1', '0');
    await price.asked;
    await vi.waitFor(() => expect(exchange.openAlgoOrders('STOP_MARKET')).toEqual([]));
    price.release();
    await exit;

    expect((await readTrade()).status).toBe('closed');
  });

  it('closes the trade, with no stop left to resize, before the price is read, and books the fees after it', async () => {
    await openEntry({ partialClosePnl: '2' });
    const price = holdThePriceOfBnb();

    const exit = reportExit('1', '0');
    await price.asked;
    expect(await readTrade()).toMatchObject({ status: 'closed', stopLossAlgoId: null, exitReason: 'TAKE_PROFIT', commissionAsset: 'BNB' });
    await expectAmounts({ entryFee: ENTRY_FEE_IN_BNB, exitFee: 0, pnl: GROSS_PROFIT + 2 });
    expect(sent.emitPositionClosed).not.toHaveBeenCalled();
    price.release();
    await exit;

    await expectAmounts({ entryFee: ENTRY_FEE, exitFee: EXIT_FEE, fees: ENTRY_FEE + EXIT_FEE, pnl: GROSS_PROFIT + 2 - ENTRY_FEE - EXIT_FEE });
    expect((await readTrade()).commissionAsset).toBe('USDT');
    expectOneCloseAnnounced(GROSS_PROFIT + 2 - ENTRY_FEE - EXIT_FEE);
  });

  it('closes every entry of the order before the first price is read', async () => {
    await openEntry();
    await openEntry();
    const price = holdThePriceOfBnb();

    const exit = reportExit('2', '0');
    await price.asked;
    expect((await readTrades()).map(({ status }) => status)).toEqual(['closed', 'closed']);
    price.release();
    await exit;

    const trades = await readTrades();
    expect(trades.reduce((sum, { exitFee }) => sum + parseFloat(exitFee ?? '0'), 0)).toBeCloseTo(EXIT_FEE, CENTS);
    expect(sent.emitPositionClosed).toHaveBeenCalledTimes(2);
  });

  it('keeps the fees another path wrote while the price was read, and announces the profit stored', async () => {
    const entry = await openEntry();
    const price = holdThePriceOfBnb();
    const exit = reportExit('1', '0');
    await price.asked;
    await getTestDatabase().update(tradeExecutions).set({ entryFee: '0.11', exitFee: '0.22', fees: '0.33', pnl: '9.67', commissionAsset: 'USDT' }).where(eq(tradeExecutions.id, entry.id));

    price.release();
    await exit;

    await expectAmounts({ entryFee: 0.11, exitFee: 0.22, fees: 0.33, pnl: 9.67 });
    expectOneCloseAnnounced(9.67);
  });

  it('adds the result of a reduction to a trade that closed while the price was read', async () => {
    const entry = await openEntry();
    const price = holdThePriceOfBnb();
    const reduction = reportExit('0.4', '0.6');
    await price.asked;
    await vi.waitFor(async () => expect(parseFloat((await readTrade()).quantity)).toBe(0.6));
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed', pnl: '5' }).where(eq(tradeExecutions.id, entry.id));

    price.release();
    await reduction;

    await expectAmounts({ partialClosePnl: 4 - EXIT_FEE, pnl: 5 + 4 - EXIT_FEE });
  });

  it('is in USDT when the close is confirmed by the check after a fired stop', async () => {
    const entry = await openEntry();
    api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '1', realizedPnl: String(GROSS_PROFIT), commission: String(EXIT_FEE_IN_BNB) });
    const accountTrades = api.apiClient.getAccountTrades.bind(api.apiClient);
    vi.spyOn(api.apiClient, 'getAccountTrades').mockImplementation(async (request) =>
      (await accountTrades(request)).map((trade) => ({ ...trade, commissionAsset: 'BNB', time: FILL_TIME })));

    await stream.verifyAlgoFillProcessed({ walletId, executionId: entry.id, symbol: SYMBOL, side: 'LONG', openedAt: FILL_TIME - ONE_HOUR_MS, exitReason: 'STOP_LOSS' });

    await expectAmounts({ entryFee: ENTRY_FEE, exitFee: EXIT_FEE, pnl: GROSS_PROFIT - ENTRY_FEE - EXIT_FEE });
    expect((await readTrade()).commissionAsset).toBe('USDT');
  });

  it('has the entry side in USDT when an entry closes because the exchange is flat', async () => {
    const entry = await openEntry();
    vi.mocked(stream.closeResidualPosition).mockRestore();
    const positionValue = parseFloat(ENTRY_PRICE) * QUANTITY;
    const estimatedExitFee = calculateTotalFees(positionValue, positionValue, { marketType: 'FUTURES' }).exitFee;

    await stream.closeResidualPosition(walletId, SYMBOL, entry.id);

    await expectAmounts({ entryFee: ENTRY_FEE, exitFee: estimatedExitFee, pnl: -(ENTRY_FEE + estimatedExitFee) });
    expect((await readTrade()).commissionAsset).toBe('USDT');
  });
});
