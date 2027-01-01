import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BALANCE_ON_EXCHANGE, createFakeFuturesBook, EXIT_PRICE, type PositionRead } from '../helpers/fake-futures-book';
import { lockTable, waitForQuietDatabase } from '../helpers/table-lock';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { autoTradingConfig, tradeExecutions, wallets } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { positionMonitorService } from '../../services/position-monitor';
import { withWriteLock } from '../../services/executions/write-op-mutex';

const book = vi.hoisted(() => ({ client: {} as Record<string, unknown> }));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => book.client),
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => {
  const filters = { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 };
  const symbolFilters = new Map(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((symbol) => [symbol, filters]));
  return { getMinNotionalFilterService: vi.fn(() => ({ getSymbolFilters: vi.fn().mockResolvedValue(symbolFilters) })) };
});

const exchange = createFakeFuturesBook();
Object.assign(book.client, exchange.client);

const BTC = 'BTCUSDT';
const ETH = 'ETHUSDT';
const SOL = 'SOLUSDT';
const QUANTITY = '0.01';
const REFUSAL = Object.assign(new Error('Margin is insufficient.'), { code: -2019 });
const REDUCE_ONLY_REFUSAL = Object.assign(new Error('ReduceOnly Order is rejected.'), { code: -2022 });

const setUp = async (walletType: 'live' | 'testnet' | 'paper' = 'live') => {
  const { user, session } = await createAuthenticatedUser();
  const keys = walletType === 'paper' ? {} : { apiKey: 'live-key', apiSecret: 'live-secret' };
  const wallet = await createTestWallet({ userId: user.id, walletType, marketType: 'FUTURES', ...keys });
  await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id });
  await getTestDatabase().update(autoTradingConfig).set({ isEnabled: true }).where(eq(autoTradingConfig.walletId, wallet.id));
  const caller = createAuthenticatedCaller(user, session);

  const openTrade = async (symbol: string) => {
    const stop = exchange.placeProtection(symbol, 'SELL', 'STOP_MARKET');
    const target = exchange.placeProtection(symbol, 'SELL', 'TAKE_PROFIT_MARKET');
    exchange.hold(symbol, QUANTITY);
    const execution = await createTestTradeExecution({
      userId: user.id, walletId: wallet.id, symbol, side: 'LONG', entryPrice: '50000', quantity: QUANTITY,
      stopLoss: '48000', stopLossAlgoId: stop, takeProfit: '54000', takeProfitAlgoId: target,
    });
    return { id: execution.id, stop, target };
  };

  const openPendingEntry = async (symbol: string, entryOrderId: string, type: 'LIMIT' | 'STOP_MARKET' = 'LIMIT') => {
    await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: entryOrderId, symbol, side: 'BUY', type, price: '49000', origQty: QUANTITY, executedQty: '0', status: 'NEW' });
    const execution = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol, side: 'LONG', status: 'pending', entryPrice: '49000', quantity: QUANTITY });
    await getTestDatabase().update(tradeExecutions).set({ entryOrderId, limitEntryPrice: '49000' }).where(eq(tradeExecutions.id, execution.id));
    return execution;
  };

  return { wallet, openTrade, openPendingEntry, stopEverything: () => caller.autoTrading.emergencyStop({ walletId: wallet.id }) };
};

const readTrade = async (id: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
  if (!row) throw new Error(`Trade ${id} not found`);
  return row;
};

const expectStillOpenWithItsOrders = async (trade: { id: string; stop: string; target: string }): Promise<void> => {
  expect(await readTrade(trade.id)).toMatchObject({ status: 'open', stopLossAlgoId: trade.stop, takeProfitAlgoId: trade.target, exitPrice: null, closedAt: null });
  expect(exchange.openOrderIds()).toEqual(expect.arrayContaining([trade.stop, trade.target]));
};

const expectClosedAtTheRealPrice = async (id: string): Promise<void> => {
  const row = await readTrade(id);
  expect(row.status).toBe('closed');
  expect(parseFloat(row.exitPrice ?? '0')).toBe(parseFloat(EXIT_PRICE));
  expect(parseFloat(row.pnl ?? '0')).not.toBe(0);
};

type AppTable = 'trade_executions' | 'orders';

const tablesAway = new Set<AppTable>();

const takeAway = async (table: AppTable): Promise<void> => {
  if (tablesAway.has(table)) return;
  await getTestDatabase().execute(sql.raw(`ALTER TABLE ${table} RENAME TO ${table}_away`));
  tablesAway.add(table);
};

const bringBack = async (table: AppTable): Promise<void> => {
  if (!tablesAway.has(table)) return;
  await getTestDatabase().execute(sql.raw(`ALTER TABLE ${table}_away RENAME TO ${table}`));
  tablesAway.delete(table);
};

const entryOutcomeUnknown = (symbol: string): string =>
  `${symbol}: an entry was cancelled, but the app could not confirm whether part of it executed. Check this symbol on the exchange.`;
const exitPriceNotFound = (symbol: string): string =>
  `${symbol}: the position is no longer on the exchange, but its exit price was not found. The trade stays open in the app until the next sync.`;

const isAccountRead = (read: PositionRead, number: number): boolean => 'accountRead' in read && read.accountRead === number;

describe('emergency stop of a futures wallet that trades on an exchange', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
  });

  afterEach(async () => {
    for (const table of [...tablesAway]) await bringBack(table);
  });

  it.each(['live', 'testnet'] as const)('closes every position and leaves no order behind, on a %s wallet', async (walletType) => {
    const { wallet, openTrade, stopEverything } = await setUp(walletType);
    const btc = await openTrade(BTC);
    const eth = await openTrade(ETH);
    exchange.placeEntry(BTC, 'BUY', 'regular');
    exchange.placeEntry(SOL, 'BUY', 'regular');
    exchange.placeEntry(SOL, 'SELL', 'conditional');
    exchange.placeProtection(BTC, 'SELL', 'STOP_MARKET', 'hand');

    await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 2, errors: [] });

    expect(exchange.openOrderIds()).toEqual([]);
    expect([exchange.amountOn(BTC), exchange.amountOn(ETH)]).toEqual([0, 0]);
    await expectClosedAtTheRealPrice(btc.id);
    await expectClosedAtTheRealPrice(eth.id);
    const [config] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, wallet.id));
    expect(config?.isEnabled).toBe(false);
    const [storedWallet] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, wallet.id));
    expect(parseFloat(storedWallet?.currentBalance ?? '0')).toBe(parseFloat(BALANCE_ON_EXCHANGE));
  });

  it('cancels the entries before the first close and keeps each stop and target until then', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.placeEntry(BTC, 'BUY', 'regular', 'app');
    exchange.placeEntry(SOL, 'BUY', 'conditional');

    await stopEverything();

    expect(exchange.closeRequests()).toEqual([{ symbol: BTC, side: 'SELL', quantity: QUANTITY, reduceOnly: true, openOrdersThen: [btc.stop, btc.target] }]);
  });

  it('closes a position the app has no trade for', async () => {
    const { stopEverything } = await setUp();
    exchange.hold(ETH, '-0.02');

    await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1 });

    expect(exchange.amountOn(ETH)).toBe(0);
    expect(exchange.closeRequests()).toMatchObject([{ symbol: ETH, side: 'BUY', quantity: '0.02', reduceOnly: true }]);
  });

  it('keeps the trade and all its orders when the close is refused, and still closes the other position', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    const eth = await openTrade(ETH);
    const plainOrderOnTheClosingSide = exchange.placeEntry(BTC, 'SELL', 'regular');
    const stopByHand = exchange.placeProtection(BTC, 'SELL', 'STOP_MARKET', 'hand');
    exchange.answerClosesOf(BTC, { refusedWith: REFUSAL }, { refusedWith: REFUSAL });

    const result = await stopEverything();

    expect(result).toMatchObject({ success: false, positionsClosed: 1, errors: [`${BTC} was not closed: ${REFUSAL.message}`] });
    await expectStillOpenWithItsOrders(btc);
    expect(exchange.openOrderIds()).toEqual([btc.stop, btc.target, plainOrderOnTheClosingSide, stopByHand]);
    await expectClosedAtTheRealPrice(eth.id);
  });

  it('closes the rest with a second order when the first one fills only in part', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.answerClosesOf(BTC, { fills: '0.004' });

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    expect(exchange.closeRequests().map(({ quantity }) => quantity)).toEqual([QUANTITY, '0.006']);
    expect(exchange.openOrderIds()).toEqual([]);
    await expectClosedAtTheRealPrice(btc.id);
  });

  it('reports what is left when the second order does not close the rest', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.answerClosesOf(BTC, { fills: '0.004' }, { fills: '0.002' });

    const result = await stopEverything();

    expect(result).toMatchObject({ success: false, errors: [`Only 0.006 of 0.01 ${BTC} was closed. The rest is still open on the exchange.`] });
    expect(exchange.closeRequests()).toHaveLength(2);
    await expectStillOpenWithItsOrders(btc);
  });

  it('keeps the trade and its orders when the close cannot be confirmed, and does not send another one', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.answerClosesOf(BTC, { unconfirmed: true });

    const result = await stopEverything();

    expect(result).toMatchObject({ success: false, errors: [`The close of ${BTC} could not be confirmed. Check it on the exchange.`] });
    expect(exchange.closeRequests()).toHaveLength(1);
    await expectStillOpenWithItsOrders(btc);
  });

  it('still closes the positions when the open orders cannot be read, and reports it', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    const entry = exchange.placeEntry(SOL, 'BUY', 'regular');
    exchange.failOpenOrderReads(new Error('Open orders not readable'));

    const result = await stopEverything();

    expect(result.success).toBe(false);
    expect(result.errors).toEqual(['The open orders could not be read, so some may still be on the exchange: Open orders not readable']);
    expect(exchange.amountOn(BTC)).toBe(0);
    expect(exchange.openOrderIds()).toContain(entry);
    await expectClosedAtTheRealPrice(btc.id);
  });

  it('still closes the positions when an entry cannot be cancelled, and reports the entry', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    const entry = exchange.placeEntry(SOL, 'BUY', 'regular');
    exchange.failCancelOf(entry, new Error('Cancel rejected by the exchange'));

    const result = await stopEverything();

    expect(result).toMatchObject({ success: false, errors: [`${SOL}: an open order could not be cancelled: Cancel rejected by the exchange`] });
    expect(exchange.openOrderIds()).toEqual([entry]);
    await expectClosedAtTheRealPrice(btc.id);
  });

  it('opens the executed part of a resting entry before it closes the position', async () => {
    const { openPendingEntry, stopEverything } = await setUp();
    const entry = exchange.placeEntry(SOL, 'BUY', 'regular', 'app');
    const pending = await openPendingEntry(SOL, entry);
    exchange.fillPartOfEntry(entry, '0.004');
    exchange.hold(SOL, '0.004');

    await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1 });

    expect(exchange.openOrderIds()).toEqual([]);
    expect(exchange.amountOn(SOL)).toBe(0);
    expect((await readTrade(pending.id)).status).toBe('cancelled');
    const opened = (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.symbol, SOL))).filter(({ id }) => id !== pending.id);
    expect(opened).toHaveLength(1);
    await expectClosedAtTheRealPrice(opened[0]!.id);
    expect(parseFloat(opened[0]!.quantity)).toBe(0.004);
  });

  it('marks a conditional entry as cancelled together with its pending trade', async () => {
    const { openPendingEntry, stopEverything } = await setUp();
    const entry = exchange.placeEntry(SOL, 'BUY', 'conditional', 'app');
    const pending = await openPendingEntry(SOL, entry, 'STOP_MARKET');

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    expect(exchange.openOrderIds()).toEqual([]);
    expect((await readTrade(pending.id)).status).toBe('cancelled');
  });

  it('asks for a check on the exchange when it is not known what a cancelled entry executed', async () => {
    const { openPendingEntry, stopEverything } = await setUp();
    const entry = exchange.placeEntry(SOL, 'BUY', 'regular', 'app');
    const pending = await openPendingEntry(SOL, entry);
    exchange.failReadOf(entry);

    const result = await stopEverything();

    expect(result).toMatchObject({
      success: false,
      errors: [`${SOL}: an entry was cancelled, but the app could not confirm whether part of it executed. Check this symbol on the exchange.`],
      problems: [{ code: 'entryOutcomeUnknown', params: { symbol: SOL } }],
    });
    expect((await readTrade(pending.id)).status).toBe('pending');
  });

  it('has nothing left to report about such an entry once the position it opened is closed', async () => {
    const { openPendingEntry, stopEverything } = await setUp();
    const entry = exchange.placeEntry(SOL, 'BUY', 'regular', 'app');
    await openPendingEntry(SOL, entry);
    exchange.fillPartOfEntry(entry, '0.004');
    exchange.hold(SOL, '0.004');
    exchange.failReadOf(entry);

    await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1, errors: [] });

    expect(exchange.amountOn(SOL)).toBe(0);
    expect(exchange.openOrderIds()).toEqual([]);
  });

  it('cancels an order that appears while the positions are being closed', async () => {
    const { openTrade, stopEverything } = await setUp();
    await openTrade(BTC);
    exchange.beforeEachClose(() => { exchange.placeEntry(SOL, 'BUY', 'regular', 'app'); });

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    expect(exchange.openOrderIds()).toEqual([]);
  });

  it('finishes when it runs again after a close was refused, with auto-trading already off', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    const eth = await openTrade(ETH);
    exchange.answerClosesOf(BTC, { refusedWith: REFUSAL });
    await expect(stopEverything()).resolves.toMatchObject({ success: false, positionsClosed: 1 });

    await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1, errors: [] });

    expect(exchange.closeRequests().map(({ symbol }) => symbol).sort()).toEqual([BTC, BTC, ETH]);
    expect(exchange.openOrderIds()).toEqual([]);
    await expectClosedAtTheRealPrice(btc.id);
    await expectClosedAtTheRealPrice(eth.id);
  });

  it('closes a position that appears while the others are being closed', async () => {
    const { openTrade, stopEverything } = await setUp();
    await openTrade(BTC);
    exchange.beforeEachClose((closeNumber) => { if (closeNumber === 1) exchange.hold(ETH, '0.02'); });

    await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 2, errors: [] });

    expect(exchange.amountOn(ETH)).toBe(0);
  });

  it('reports a position that is still there after the last round of closes', async () => {
    const { openTrade, stopEverything } = await setUp();
    await openTrade(BTC);
    exchange.beforeEachClose((closeNumber) => {
      if (closeNumber === 1) exchange.hold(ETH, '0.02');
      if (closeNumber === 2) exchange.hold(SOL, '0.03');
    });

    const result = await stopEverything();

    expect(result).toMatchObject({ success: false, errors: [`The close of ${SOL} could not be confirmed. Check it on the exchange.`] });
    expect(exchange.closeRequests().map(({ symbol }) => symbol)).toEqual([BTC, ETH]);
  });

  it('cancels the remaining orders when they can be read again after the closes', async () => {
    const { openTrade, stopEverything } = await setUp();
    await openTrade(BTC);
    exchange.placeEntry(SOL, 'BUY', 'regular');
    exchange.failOpenOrderReads(new Error('Open orders not readable'));
    exchange.beforeEachClose(() => exchange.failOpenOrderReads(null));

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    expect(exchange.openOrderIds()).toEqual([]);
  });

  it('says so when the last read of the positions fails', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.beforeEachClose(() => exchange.failAccountPositionReads(new Error('Positions not readable')));

    const result = await stopEverything();

    expect(result).toMatchObject({ success: false, positionsClosed: 1, errors: ['The positions could not be read at the end, so one may still be open on the exchange: Positions not readable'] });
    await expectClosedAtTheRealPrice(btc.id);
  });

  it('fails as a whole and touches no trade when the positions cannot be read at all', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.failAccountPositionReads(new Error('Positions not readable'));

    await expect(stopEverything()).rejects.toThrow('Positions not readable');

    await expectStillOpenWithItsOrders(btc);
  });

  it('says so and still closes everything when auto-trading cannot be turned off', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    const stopWatchers = vi.spyOn(autoTradingScheduler, 'stopAllWatchersForWallet').mockRejectedValueOnce(new Error('Watchers not stopped'));

    const result = await stopEverything();
    stopWatchers.mockRestore();

    expect(result).toMatchObject({ success: false, errors: ['Auto-trading could not be fully turned off, so it may open new positions: Watchers not stopped'] });
    await expectClosedAtTheRealPrice(btc.id);
  });

  it('books only what is still open when a part was already booked from the exchange report', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.answerClosesOf(BTC, { fills: '0.004' });
    exchange.beforeEachClose(async (closeNumber) => {
      if (closeNumber !== 2) return;
      await getTestDatabase().update(tradeExecutions).set({ quantity: '0.006', partialClosePnl: '100' }).where(eq(tradeExecutions.id, btc.id));
    });

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    const row = await readTrade(btc.id);
    expect(row.status).toBe('closed');
    expect(parseFloat(row.quantity)).toBe(0.006);
    expect(parseFloat(row.pnl ?? '0')).toBeGreaterThan(100);
  });

  it('reports the part that was closed when the order for the rest is refused', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.answerClosesOf(BTC, { fills: '0.004' }, { refusedWith: REFUSAL });

    const result = await stopEverything();

    expect(result.errors).toEqual([`Only 0.004 of 0.01 ${BTC} was closed. The rest is still open on the exchange.`]);
    await expectStillOpenWithItsOrders(btc);
  });

  it('closes the trade at its real exit when its stop runs just before the close order', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.answerClosesOf(BTC, { refusedWith: REDUCE_ONLY_REFUSAL });
    exchange.beforeEachClose(() => {
      exchange.hold(BTC, '0');
      exchange.recordExitOf(BTC);
    });

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    expect(exchange.openOrderIds()).toEqual([]);
    await expectClosedAtTheRealPrice(btc.id);
  });

  it('closes the trade at its real exit when the position is already gone', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.hold(BTC, '0');
    exchange.recordExitOf(BTC);

    await expect(stopEverything()).resolves.toMatchObject({ success: true, errors: [] });

    expect(exchange.closeRequests()).toEqual([]);
    expect(exchange.openOrderIds()).toEqual([]);
    await expectClosedAtTheRealPrice(btc.id);
  });

  it('leaves the trade open and reports it when the position is gone and its exit is not found', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.hold(BTC, '0');

    const result = await stopEverything();

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([`${BTC}: the position is no longer on the exchange, but its exit price was not found. The trade stays open in the app until the next sync.`]);
    expect((await readTrade(btc.id)).status).toBe('open');
  });

  describe('while the trades of the app cannot be read', () => {
    const OUTAGES: Array<{ moment: string; starts: (read: PositionRead) => boolean; endsAtRead?: (read: PositionRead) => boolean; endsAtTheClose?: boolean; errors: string[] }> = [
      { moment: 'when the entries are chosen and the symbols are listed', starts: (read) => isAccountRead(read, 1), endsAtRead: (read) => isAccountRead(read, 2), errors: [entryOutcomeUnknown(SOL)] },
      { moment: 'right before the close', starts: (read) => 'symbol' in read, endsAtTheClose: true, errors: [] },
      { moment: 'when the last round is listed', starts: (read) => isAccountRead(read, 3), errors: [] },
    ];

    it.each(OUTAGES)('$moment, it still closes the position and leaves no order', async ({ starts, endsAtRead, endsAtTheClose, errors }) => {
      const { openTrade, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      exchange.placeEntry(BTC, 'BUY', 'regular');
      exchange.placeEntry(SOL, 'BUY', 'regular');
      let hasFailed = false;
      exchange.beforeEachPositionRead(async (read) => {
        if (endsAtRead?.(read)) await bringBack('trade_executions');
        if (hasFailed || !starts(read)) return;
        hasFailed = true;
        await takeAway('trade_executions');
      });
      exchange.beforeEachClose(async () => {
        if (endsAtTheClose) await bringBack('trade_executions');
      });

      const result = await stopEverything();
      await bringBack('trade_executions');

      expect(hasFailed).toBe(true);
      expect(result).toMatchObject({ success: errors.length === 0, positionsClosed: 1, errors });
      expect(exchange.amountOn(BTC)).toBe(0);
      expect(exchange.openOrderIds()).toEqual([]);
      expect(exchange.closeRequests()).toHaveLength(1);
      await expectClosedAtTheRealPrice(btc.id);
    });

    it('the whole time, it closes the position, leaves no order and says that the trade stays open in the app', async () => {
      const { openTrade, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      exchange.placeEntry(SOL, 'BUY', 'regular');
      await takeAway('trade_executions');

      const result = await stopEverything();
      await bringBack('trade_executions');

      expect(result).toMatchObject({ success: false, positionsClosed: 1, errors: [entryOutcomeUnknown(SOL), exitPriceNotFound(BTC)] });
      expect(exchange.amountOn(BTC)).toBe(0);
      expect(exchange.openOrderIds()).toEqual([]);
      expect((await readTrade(btc.id)).status).toBe('open');
    });

    it('from the close on, it says that the position closed and that the trade stays open in the app', async () => {
      const { openTrade, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      exchange.beforeEachClose(() => takeAway('trade_executions'));

      const result = await stopEverything();
      await bringBack('trade_executions');

      expect(result).toMatchObject({ success: false, positionsClosed: 1, errors: [exitPriceNotFound(BTC)] });
      expect(exchange.amountOn(BTC)).toBe(0);
      expect(exchange.openOrderIds()).toEqual([]);
      expect((await readTrade(btc.id)).status).toBe('open');
    });

    it('from the close to the last round, it closes the trade in that round at its real exit', async () => {
      const { openTrade, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      exchange.beforeEachClose(() => takeAway('trade_executions'));
      exchange.beforeEachPositionRead(async (read) => {
        if (isAccountRead(read, 3)) await bringBack('trade_executions');
      });

      await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1, errors: [] });

      expect(exchange.closeRequests()).toHaveLength(1);
      await expectClosedAtTheRealPrice(btc.id);
    });
  });

  it('closes the trade and cancels its orders when the close order cannot be recorded', async () => {
    const { openTrade, stopEverything } = await setUp();
    const btc = await openTrade(BTC);
    exchange.beforeEachClose(() => takeAway('orders'));

    await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1, errors: [] });

    expect(exchange.openOrderIds()).toEqual([]);
    await expectClosedAtTheRealPrice(btc.id);
  });

  describe('while another connection locks the trades of the app', () => {
    let release: () => Promise<void> = async () => undefined;

    afterEach(async () => {
      await release();
    });

    it('from the start, it closes everything, returns, and nothing late changes a trade or an entry', async () => {
      const { openTrade, openPendingEntry, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      const entry = exchange.placeEntry(SOL, 'BUY', 'regular', 'app');
      const pending = await openPendingEntry(SOL, entry);
      exchange.fillPartOfEntry(entry, '0.004');
      exchange.hold(SOL, '0.004');
      exchange.placeEntry(ETH, 'BUY', 'regular');
      release = await lockTable('trade_executions');

      const result = await stopEverything();

      expect(result).toMatchObject({ success: false, positionsClosed: 2, errors: [entryOutcomeUnknown(ETH), exitPriceNotFound(BTC), exitPriceNotFound(SOL)] });
      expect([exchange.amountOn(BTC), exchange.amountOn(SOL)]).toEqual([0, 0]);
      expect(exchange.openOrderIds()).toEqual([]);
      await release();
      await waitForQuietDatabase();
      expect((await readTrade(btc.id)).status).toBe('open');
      expect((await readTrade(pending.id)).status).toBe('pending');
      expect(await getTestDatabase().select().from(tradeExecutions)).toHaveLength(2);
    });

    it('from the close on, it cancels the orders, returns, and nothing late changes the trade', async () => {
      const { openTrade, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      exchange.beforeEachClose(async () => { release = await lockTable('trade_executions'); });

      const result = await stopEverything();

      expect(result).toMatchObject({ success: false, positionsClosed: 1, errors: [exitPriceNotFound(BTC)] });
      expect(exchange.openOrderIds()).toEqual([]);
      await release();
      await waitForQuietDatabase();
      expect((await readTrade(btc.id)).status).toBe('open');
    });
  });

  describe('while another operation holds the symbol', () => {
    const closeNotConfirmed = `The close of ${BTC} could not be confirmed. Check it on the exchange.`;

    const holdSymbol = (walletId: string): (() => Promise<void>) => {
      let finish: () => void = () => undefined;
      void withWriteLock(walletId, BTC, () => new Promise<void>((resolve) => { finish = resolve; }));
      return async () => {
        finish();
        await withWriteLock(walletId, BTC, async () => undefined);
      };
    };

    it('and never ends, it closes the position once and names the symbol', async () => {
      const { wallet, openTrade, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      const eth = await openTrade(ETH);
      const finishOperation = holdSymbol(wallet.id);
      await Promise.resolve();

      const result = await stopEverything();

      expect(result).toMatchObject({ success: false, positionsClosed: 2, errors: [closeNotConfirmed] });
      expect(exchange.openOrderIds()).toEqual([]);
      expect(exchange.closeRequests().map(({ symbol }) => symbol)).toEqual([ETH, BTC]);
      await expectClosedAtTheRealPrice(btc.id);
      await expectClosedAtTheRealPrice(eth.id);
      exchange.hold(BTC, '0.03');
      await finishOperation();
      expect(exchange.closeRequests()).toHaveLength(2);
      expect(exchange.amountOn(BTC)).toBe(0.03);
    });

    it('and ends after one second, it waits and closes the position once', async () => {
      const { wallet, openTrade, stopEverything } = await setUp();
      const btc = await openTrade(BTC);
      const finishOperation = holdSymbol(wallet.id);
      await Promise.resolve();
      setTimeout(() => void finishOperation(), 1_000);

      await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1, errors: [] });

      expect(exchange.closeRequests()).toHaveLength(1);
      expect(exchange.openOrderIds()).toEqual([]);
      await expectClosedAtTheRealPrice(btc.id);
    });

    it('and ends during the last read, it reads again and has nothing to report', async () => {
      const { wallet, openTrade, stopEverything } = await setUp();
      await openTrade(BTC);
      const finishOperation = holdSymbol(wallet.id);
      await Promise.resolve();
      let lastRead = 0;
      exchange.beforeEachPositionRead(async (read) => {
        if (!('accountRead' in read)) return;
        lastRead = read.accountRead;
        if (isAccountRead(read, 4)) await finishOperation();
      });

      await expect(stopEverything()).resolves.toMatchObject({ success: true, positionsClosed: 1, errors: [] });

      expect(lastRead).toBe(5);
    });

    it('and opens a new position at its end, it names the symbol', async () => {
      const { wallet, openTrade, stopEverything } = await setUp();
      await openTrade(BTC);
      const finishOperation = holdSymbol(wallet.id);
      await Promise.resolve();
      exchange.beforeEachPositionRead(async (read) => {
        if (!isAccountRead(read, 4)) return;
        await finishOperation();
        exchange.hold(BTC, '-0.01');
      });

      await expect(stopEverything()).resolves.toMatchObject({ success: false, errors: [closeNotConfirmed] });
    });
  });

  it('refuses a second emergency stop while the first one runs', async () => {
    const { openTrade, stopEverything } = await setUp();
    await openTrade(BTC);
    const releaseCloses = exchange.holdCloses();

    const first = stopEverything();
    await vi.waitFor(() => expect(exchange.closeRequests()).toHaveLength(1));
    await expect(stopEverything()).rejects.toMatchObject({ code: 'CONFLICT' });
    releaseCloses();

    await expect(first).resolves.toMatchObject({ success: true });
    expect(exchange.closeRequests()).toHaveLength(1);
  });

  it('closes the trades of a paper wallet without sending an order to the exchange', async () => {
    const { wallet, stopEverything } = await setUp('paper');
    const trade = await createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: BTC, side: 'LONG', entryPrice: '50000', quantity: QUANTITY });
    exchange.hold(BTC, QUANTITY);
    const readPrice = vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(51_000);

    await expect(stopEverything()).resolves.toMatchObject({ success: true });
    readPrice.mockRestore();

    expect((await readTrade(trade.id)).status).toBe('closed');
    expect(exchange.closeRequests()).toEqual([]);
  });
});
