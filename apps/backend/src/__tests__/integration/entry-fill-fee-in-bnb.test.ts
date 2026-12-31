import { USDMClient, type WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { forgetCommissionPrices } from '../../services/wallets/commission-in-quote-asset';
import { encryptApiKey } from '../../services/account/encryption';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const SYMBOL = 'BTCUSDT';
const LIMIT_PRICE = 49_800;
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 52_000;
const ORDER_QUANTITY = 0.01;
const FIRST_PART = 0.003;
const SECOND_PART = 0.002;
const LAST_PART = 0.005;
const HELD_QUANTITY = 0.02;
const HELD_FEE_IN_USDT = 0.2;
const BNB_PRICE = 500;
const CENTS = 6;
const A_FEW_SECONDS_MS = 8_000;

const inUsdt = (quantity: number): number => quantity * fakeFuturesAccount.COMMISSION_PER_UNIT;
const inBnb = (usdt: number): number => Number((usdt / BNB_PRICE).toFixed(8));

type Kline = [openTime: number, open: string, high: string, low: string, close: string];

describe('the fee of an entry fill paid in BNB', () => {
  const accountTrades = fakeFuturesAccount.Client.prototype.getAccountTrades;
  const readCandles = vi.fn<(request: { startTime: number }) => Promise<Kline[]>>();
  let stream: BinanceFuturesUserStreamService;
  let wallet: Wallet;
  let caller: ReturnType<typeof createAuthenticatedCaller>;

  const priceOfBnbIsKnown = (): void => {
    forgetCommissionPrices();
    readCandles.mockImplementation(async ({ startTime }) => [[startTime, '1', '1', '1', String(BNB_PRICE)]]);
  };

  const priceOfBnbCannotBeRead = (): void => {
    forgetCommissionPrices();
    readCandles.mockRejectedValue(new Error('exchange unavailable'));
  };

  const holdThePriceOfBnb = (): { asked: Promise<void>; release: () => void } => {
    forgetCommissionPrices();
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const asked = new Promise<void>((resolve) => {
      readCandles.mockImplementation(async ({ startTime }) => {
        resolve();
        await released;
        return [[startTime, '1', '1', '1', String(BNB_PRICE)]];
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
    fakeFuturesAccount.reset();
    priceOfBnbIsKnown();
    Object.assign(fakeFuturesAccount.Client.prototype, { getKlines: readCandles });
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAccountTrades').mockImplementation(async function paidInBnb(this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
      const trades = await accountTrades.call(this, request);
      return trades.map((trade) => ({ ...trade, commission: String(inBnb(parseFloat(trade.commission))), commissionAsset: 'BNB' }));
    });
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey: encryptApiKey('live-api-key'),
      apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => undefined);
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: new USDMClient() });
  });

  afterEach(() => {
    vi.useRealTimers();
    stream.stop();
    vi.restoreAllMocks();
    readCandles.mockReset();
  });

  const placeLimitOrder = async (): Promise<string> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'LIMIT', quantity: String(ORDER_QUANTITY),
      price: String(LIMIT_PRICE), referencePrice: fakeFuturesAccount.MARK_PRICE, stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT),
    });
    return fakeFuturesAccount.lastOrderId();
  };

  const holdPosition = async (columns: Partial<typeof tradeExecutions.$inferInsert>): Promise<void> => {
    fakeFuturesAccount.hold(HELD_QUANTITY, fakeFuturesAccount.MARK_PRICE);
    await getTestDatabase().insert(tradeExecutions).values({
      id: generateEntityId(), userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', status: 'open', marketType: 'FUTURES',
      entryPrice: String(fakeFuturesAccount.MARK_PRICE), quantity: String(HELD_QUANTITY), openedAt: new Date(), leverage: 10, ...columns,
    });
  };

  const paidInBnb = ({ o, ...event }: FuturesOrderUpdate): FuturesOrderUpdate => ({
    ...event,
    o: { ...o, n: String(inBnb(parseFloat(o.n))), N: 'BNB' },
  });

  const reportFill = (orderId: string, quantity: number): Promise<void> =>
    handleOrderUpdate(stream, wallet.id, paidInBnb(fakeFuturesAccount.fill(orderId, quantity, LIMIT_PRICE)));

  const onlyRowWith = async (status: string) => {
    const rows = await getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, status)));
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };

  const expectEntryFee = async (amount: number, asset: string): Promise<void> => {
    const { entryFee, commissionAsset } = await onlyRowWith('open');
    expect(commissionAsset).toBe(asset);
    expect(parseFloat(entryFee ?? '0')).toBeCloseTo(amount, CENTS);
  };

  it.each([
    ['one report', [ORDER_QUANTITY]],
    ['three parts', [FIRST_PART, SECOND_PART, LAST_PART]],
  ])('is stored in USDT when the order fills in %s', async (_reports, quantities) => {
    const orderId = await placeLimitOrder();

    for (const quantity of quantities) await reportFill(orderId, quantity);

    await expectEntryFee(inUsdt(ORDER_QUANTITY), 'USDT');
  });

  it('keeps what was counted for the order in the asset of the open row while the rest is pending', async () => {
    const orderId = await placeLimitOrder();

    await reportFill(orderId, FIRST_PART);

    const { entryFee, commissionAsset } = await onlyRowWith('pending');
    expect([parseFloat(entryFee!), commissionAsset]).toEqual([inUsdt(FIRST_PART), 'USDT']);
  });

  it('is counted once in USDT when only the price of a later part can be read', async () => {
    const orderId = await placeLimitOrder();
    priceOfBnbCannotBeRead();
    await reportFill(orderId, FIRST_PART);
    await expectEntryFee(inBnb(inUsdt(FIRST_PART)), 'BNB');

    priceOfBnbIsKnown();
    await reportFill(orderId, SECOND_PART);
    await expectEntryFee(inUsdt(FIRST_PART + SECOND_PART), 'USDT');
    await reportFill(orderId, LAST_PART);

    await expectEntryFee(inUsdt(ORDER_QUANTITY), 'USDT');
  });

  it('is kept as paid, and counted once, when no price can be read', async () => {
    const orderId = await placeLimitOrder();
    priceOfBnbCannotBeRead();

    await reportFill(orderId, FIRST_PART);
    await reportFill(orderId, SECOND_PART);
    await reportFill(orderId, LAST_PART);

    await expectEntryFee(inBnb(inUsdt(FIRST_PART)) + inBnb(inUsdt(SECOND_PART)) + inBnb(inUsdt(LAST_PART)), 'BNB');
  });

  it('never adds BNB to a fee stored in USDT', async () => {
    const orderId = await placeLimitOrder();
    await reportFill(orderId, FIRST_PART);

    priceOfBnbCannotBeRead();
    await reportFill(orderId, ORDER_QUANTITY - FIRST_PART);

    await expectEntryFee(inUsdt(FIRST_PART), 'USDT');
  });

  it('joins the fee of a held position in USDT, with a part whose price could not be read counted by the next one', async () => {
    await holdPosition({ entryFee: String(HELD_FEE_IN_USDT), commissionAsset: 'USDT' });
    const orderId = await placeLimitOrder();
    priceOfBnbCannotBeRead();
    await reportFill(orderId, FIRST_PART);
    await expectEntryFee(HELD_FEE_IN_USDT, 'USDT');

    priceOfBnbIsKnown();
    await reportFill(orderId, ORDER_QUANTITY - FIRST_PART);

    await expectEntryFee(HELD_FEE_IN_USDT + inUsdt(ORDER_QUANTITY), 'USDT');
  });

  it('converts the fee of a held position stored in BNB before it joins it', async () => {
    await holdPosition({ entryFee: String(inBnb(HELD_FEE_IN_USDT)), commissionAsset: 'BNB' });
    const orderId = await placeLimitOrder();

    await reportFill(orderId, FIRST_PART);
    await reportFill(orderId, ORDER_QUANTITY - FIRST_PART);

    await expectEntryFee(HELD_FEE_IN_USDT + inUsdt(ORDER_QUANTITY), 'USDT');
  });

  it('leaves the stop in place and the position free for other work while the price is read', async () => {
    const orderId = await placeLimitOrder();
    const price = holdThePriceOfBnb();

    const firstPart = reportFill(orderId, FIRST_PART);
    await price.asked;
    expect(fakeFuturesAccount.workingProtection()).toEqual([
      ['STOP_MARKET', STOP_LOSS, FIRST_PART],
      ['TAKE_PROFIT_MARKET', TAKE_PROFIT, FIRST_PART],
    ]);
    expect(await stream.withPyramidLock(wallet.id, SYMBOL, async () => 'free')).toBe('free');
    const lastPart = reportFill(orderId, ORDER_QUANTITY - FIRST_PART);
    await vi.waitFor(async () => expect(parseFloat((await onlyRowWith('open')).quantity)).toBe(ORDER_QUANTITY));
    price.release();
    await Promise.all([firstPart, lastPart]);

    await expectEntryFee(inUsdt(ORDER_QUANTITY), 'USDT');
  });

  it('leaves the position free for other work while the price of an order filled in one report is read', async () => {
    const orderId = await placeLimitOrder();
    const price = holdThePriceOfBnb();

    const fill = reportFill(orderId, ORDER_QUANTITY);
    await price.asked;
    const otherWork = vi.fn(async () => undefined);
    void stream.withPyramidLock(wallet.id, SYMBOL, otherWork);
    await new Promise((resolve) => setImmediate(resolve));
    expect(otherWork).toHaveBeenCalledTimes(1);
    price.release();
    await fill;

    await expectEntryFee(inUsdt(ORDER_QUANTITY), 'USDT');
  });

  it.each([
    ['in order', [0, 1]],
    ['in the other order', [1, 0]],
  ])('is counted once when the prices of two parts arrive together %s', async (_order, answers) => {
    const orderId = await placeLimitOrder();
    const answer: Array<() => void> = [];
    forgetCommissionPrices();
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAccountTrades').mockImplementation(async function answeredLater(this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
      const trades = await accountTrades.call(this, request);
      await new Promise<void>((resolve) => answer.push(resolve));
      return trades;
    });

    const parts = [reportFill(orderId, FIRST_PART)];
    await vi.waitFor(() => expect(answer).toHaveLength(1));
    parts.push(reportFill(orderId, SECOND_PART));
    await vi.waitFor(() => expect(answer).toHaveLength(2));
    for (const index of answers) {
      answer[index]!();
      await parts[index];
    }

    await expectEntryFee(inUsdt(FIRST_PART + SECOND_PART), 'USDT');
  });

  it('is counted once when the trades already show a part whose own trades cannot be read', async () => {
    const orderId = await placeLimitOrder();
    const firstReport = paidInBnb(fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE));
    const secondReport = paidInBnb(fakeFuturesAccount.fill(orderId, SECOND_PART, LIMIT_PRICE));
    await handleOrderUpdate(stream, wallet.id, firstReport);
    await expectEntryFee(inUsdt(FIRST_PART + SECOND_PART), 'USDT');

    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAccountTrades').mockRejectedValueOnce(new Error('exchange unavailable'));
    await handleOrderUpdate(stream, wallet.id, secondReport);

    await expectEntryFee(inUsdt(FIRST_PART + SECOND_PART), 'USDT');
  });

  it('is stored in USDT when only the cancel report shows the part', async () => {
    const orderId = await placeLimitOrder();
    fakeFuturesAccount.fillWithoutAReport(orderId, FIRST_PART, LIMIT_PRICE);

    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.end(orderId, 'CANCELED'));

    await expectEntryFee(inUsdt(FIRST_PART), 'USDT');
    await onlyRowWith('cancelled');
  });

  it('is still counted when the rest is cancelled while the price of the part is read', async () => {
    const orderId = await placeLimitOrder();
    const price = holdThePriceOfBnb();
    const part = reportFill(orderId, FIRST_PART);
    await price.asked;

    const lock = vi.spyOn(stream, 'withPyramidLock');
    const cancel = handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.end(orderId, 'CANCELED'));
    await vi.waitFor(() => expect(lock).toHaveBeenCalled());
    await lock.mock.results[0]!.value;
    await new Promise((resolve) => setImmediate(resolve));
    price.release();
    await Promise.all([part, cancel]);

    await expectEntryFee(inUsdt(FIRST_PART), 'USDT');
    await onlyRowWith('cancelled');
  });

  it.each([
    ['the price', false],
    ['the trades and the price', true],
  ])('does not hold the cancel for more than a few seconds when the exchange never answers for %s', async (_what, isSilentOnTrades) => {
    const orderId = await placeLimitOrder();
    const neverAnswered = new Promise<never>(() => undefined);
    const asked = new Promise<void>((resolve) => {
      forgetCommissionPrices();
      const neverAnswer = (): Promise<never> => {
        resolve();
        return neverAnswered;
      };
      readCandles.mockImplementation(neverAnswer);
      if (isSilentOnTrades) vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAccountTrades').mockImplementation(neverAnswer);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const part = reportFill(orderId, FIRST_PART);
    await asked;
    const lock = vi.spyOn(stream, 'withPyramidLock');
    const cancel = handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.end(orderId, 'CANCELED'));
    while (lock.mock.calls.length === 0) await new Promise((resolve) => setImmediate(resolve));
    expect(fakeFuturesAccount.workingProtection()).toEqual([
      ['STOP_MARKET', STOP_LOSS, FIRST_PART],
      ['TAKE_PROFIT_MARKET', TAKE_PROFIT, FIRST_PART],
    ]);

    await vi.advanceTimersByTimeAsync(A_FEW_SECONDS_MS);
    vi.useRealTimers();
    await Promise.all([part, cancel]);

    await expectEntryFee(inBnb(inUsdt(FIRST_PART)), 'BNB');
    await onlyRowWith('cancelled');
  });

  it('is counted when the cancel arrives while the part waits for the position lock', async () => {
    const orderId = await placeLimitOrder();
    let releaseTheLock: () => void = () => undefined;
    const lock = vi.spyOn(stream, 'withPyramidLock');
    const otherWork = stream.withPyramidLock(wallet.id, SYMBOL, () => new Promise<void>((resolve) => {
      releaseTheLock = resolve;
    }));
    const part = reportFill(orderId, FIRST_PART);
    await vi.waitFor(() => expect(lock).toHaveBeenCalledTimes(2));
    const cancel = handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.end(orderId, 'CANCELED'));
    await vi.waitFor(() => expect(lock).toHaveBeenCalledTimes(3));

    releaseTheLock();
    await Promise.all([otherWork, part, cancel]);

    expect(fakeFuturesAccount.workingProtection()).toEqual([
      ['STOP_MARKET', STOP_LOSS, FIRST_PART],
      ['TAKE_PROFIT_MARKET', TAKE_PROFIT, FIRST_PART],
    ]);
    await expectEntryFee(inUsdt(FIRST_PART), 'USDT');
    await onlyRowWith('cancelled');
  });

  it('is stored in USDT when the report corrects the price of an entry already recorded', async () => {
    const orderId = await placeLimitOrder();
    const report = paidInBnb(fakeFuturesAccount.fill(orderId, ORDER_QUANTITY, LIMIT_PRICE));
    await getTestDatabase()
      .update(tradeExecutions)
      .set({ status: 'open', entryPrice: '0', entryFee: null, commissionAsset: null })
      .where(eq(tradeExecutions.entryOrderId, orderId));

    await handleOrderUpdate(stream, wallet.id, report);

    expect(parseFloat((await onlyRowWith('open')).entryPrice)).toBe(LIMIT_PRICE);
    await expectEntryFee(inUsdt(ORDER_QUANTITY), 'USDT');
  });
});
