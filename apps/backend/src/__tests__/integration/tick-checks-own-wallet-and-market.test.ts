import type { PositionSide } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import { createPriceStreamHarness } from '../helpers/price-stream-harness';
import type { SdkStreamMarket } from '../helpers/price-stream-harness';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = 0.01;
const ENTRY_PRICE = 100;
const NEAR_STOP = 99;
const FAR_STOP = 95;
const PRICE_PAST_THE_NEAR_STOP = 98.9;
const PRICE_PAST_THE_FAR_STOP = 94.9;
const NEAR_TARGET = 101;
const FAR_TARGET = 105;
const PRICE_PAST_THE_NEAR_TARGET = 101.1;
const PRICE_PAST_THE_FAR_TARGET = 105.1;
const EXCHANGE_BALANCE = '10000';
const FIRST_EXIT_ORDER_ID = 4_070_000_000;
const EXIT_ORDER_TIME = 1_780_000_000_000;

interface ExchangeOrder {
  walletId: string;
  symbol: string;
  side: string;
  type: string;
  quantity: number;
  reduceOnly: boolean;
}

interface SubmittedOrder {
  symbol: string;
  side: string;
  type: string;
  quantity: string | number;
  reduceOnly?: boolean;
}

const exchange = vi.hoisted(() => ({
  orders: [] as ExchangeOrder[],
  lastPrice: 0,
  answersAfter: Promise.resolve(),
  onOrder: (): void => undefined,
}));

const fillOnExchange = async (wallet: Pick<Wallet, 'id'>, order: SubmittedOrder) => {
  exchange.orders.push({
    walletId: wallet.id,
    symbol: order.symbol,
    side: order.side,
    type: order.type,
    quantity: Number(order.quantity),
    reduceOnly: order.reduceOnly === true,
  });
  const orderId = String(FIRST_EXIT_ORDER_ID + exchange.orders.length);
  exchange.onOrder();
  await exchange.answersAfter;
  return {
    orderId,
    symbol: order.symbol,
    status: 'FILLED',
    side: order.side,
    type: order.type,
    price: '0',
    avgPrice: String(exchange.lastPrice),
    origQty: String(order.quantity),
    executedQty: String(order.quantity),
    reduceOnly: order.reduceOnly === true,
    time: EXIT_ORDER_TIME,
    updateTime: EXIT_ORDER_TIME,
  };
};

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Pick<Wallet, 'id'>) => ({
    submitOrder: (order: SubmittedOrder) => fillOnExchange(wallet, order),
    cancelOrder: () => Promise.resolve(),
    cancelAlgoOrder: () => Promise.resolve(),
  }),
  getSpotClient: (wallet: Pick<Wallet, 'id'>) => ({
    submitOrder: (order: SubmittedOrder) => fillOnExchange(wallet, order),
    cancelOrder: () => Promise.resolve(),
  }),
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: () => Promise.resolve(new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]])),
  }),
}));

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: () => ({}),
  getAccountInfo: () => Promise.resolve({ totalWalletBalance: EXCHANGE_BALANCE }),
  getPositions: () => Promise.resolve([]),
  cancelAllFuturesAlgoOrders: () => Promise.resolve(undefined),
}));

const WALLET_OPTIONS_BY_KIND = {
  'paper futures': { walletType: 'paper', marketType: 'FUTURES' },
  'paper spot': { walletType: 'paper', marketType: 'SPOT' },
  'live futures': { walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' },
} as const;

type WalletKind = keyof typeof WALLET_OPTIONS_BY_KIND;

interface Levels {
  stopLoss?: number;
  takeProfit?: number;
}

const newUserId = async (): Promise<string> => (await createAuthenticatedUser()).user.id;

const openLongOn = async (kind: WalletKind, levels: Levels, userId?: string) => {
  const wallet = await createTestWallet({ userId: userId ?? (await newUserId()), ...WALLET_OPTIONS_BY_KIND[kind] });
  const execution = await addLongTo(wallet, levels);
  return { wallet, execution };
};

const addLongTo = (wallet: Wallet, levels: Levels) => addPositionTo(wallet, 'LONG', levels);

const addPositionTo = (wallet: Wallet, side: PositionSide, levels: Levels) =>
  createTestTradeExecution({
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side,
    entryPrice: String(ENTRY_PRICE),
    quantity: String(QUANTITY),
    status: 'open',
    marketType: wallet.marketType ?? 'FUTURES',
    ...(levels.stopLoss === undefined ? {} : { stopLoss: String(levels.stopLoss) }),
    ...(levels.takeProfit === undefined ? {} : { takeProfit: String(levels.takeProfit) }),
  });

const statusOf = async (execution: { id: string }): Promise<string | null | undefined> => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
  return row?.status;
};

describe('a price tick checks stops and targets', () => {
  const priceStream = createPriceStreamHarness();

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange.orders.length = 0;
    exchange.answersAfter = Promise.resolve();
    exchange.onOrder = () => undefined;
  });

  afterEach(() => {
    priceStream.stopAll();
    vi.restoreAllMocks();
  });

  const tickArrives = async (price: number, from: SdkStreamMarket = 'usdm'): Promise<void> => {
    exchange.lastPrice = price;
    await priceStream.receive([{ symbol: SYMBOL, from, price }]);
  };

  const marketCloseOf = (wallet: Wallet): ExchangeOrder =>
    ({ walletId: wallet.id, symbol: SYMBOL, side: 'SELL', type: 'MARKET', quantity: QUANTITY, reduceOnly: true });

  describe('only on the market the tick came from', () => {
    it.each([
      { tick: 'futures', from: 'usdm', closes: 'paper futures', staysOpen: 'paper spot' },
      { tick: 'spot', from: 'spot', closes: 'paper spot', staysOpen: 'paper futures' },
    ] as const)('a $tick tick closes the $closes position at its stop and leaves the $staysOpen one open', async ({ from, closes, staysOpen }) => {
      const userId = await newUserId();
      const reached = await openLongOn(closes, { stopLoss: NEAR_STOP }, userId);
      const otherMarket = await openLongOn(staysOpen, { stopLoss: NEAR_STOP }, userId);

      await tickArrives(PRICE_PAST_THE_NEAR_STOP, from);

      expect(await statusOf(reached.execution)).toBe('closed');
      expect(await statusOf(otherMarket.execution)).toBe('open');
    });
  });

  it('nothing for a tick from a market the app does not trade', async () => {
    const futures = await openLongOn('paper futures', { stopLoss: NEAR_STOP });
    const spot = await openLongOn('paper spot', { stopLoss: NEAR_STOP });

    await tickArrives(PRICE_PAST_THE_NEAR_STOP, 'coinm');

    expect([await statusOf(futures.execution), await statusOf(spot.execution)]).toEqual(['open', 'open']);
  });

  describe('of one wallet whatever happens to the close of another', () => {
    it('while the exchange has not answered the close of the other wallet', async () => {
      const live = await openLongOn('live futures', { stopLoss: NEAR_STOP });
      const paper = await openLongOn('paper futures', { stopLoss: NEAR_STOP });
      let answer: () => void = () => undefined;
      exchange.answersAfter = new Promise<void>((resolve) => { answer = resolve; });
      const orderReceived = new Promise<void>((resolve) => { exchange.onOrder = resolve; });

      const firstTick = tickArrives(PRICE_PAST_THE_NEAR_STOP);
      await orderReceived;
      await tickArrives(PRICE_PAST_THE_NEAR_STOP);
      const statusesBeforeTheAnswer = [await statusOf(live.execution), await statusOf(paper.execution)];
      answer();
      await firstTick;

      expect(statusesBeforeTheAnswer).toEqual(['open', 'closed']);
      expect(exchange.orders).toEqual([marketCloseOf(live.wallet)]);
      expect(await statusOf(live.execution)).toBe('closed');
    });

    it('when the exchange refuses the close of the other wallet', async () => {
      const live = await openLongOn('live futures', { stopLoss: NEAR_STOP });
      const paper = await openLongOn('paper futures', { stopLoss: NEAR_STOP });
      exchange.onOrder = () => { throw new Error('Margin is insufficient.'); };

      await tickArrives(PRICE_PAST_THE_NEAR_STOP);

      expect(exchange.orders).toEqual([marketCloseOf(live.wallet)]);
      expect([await statusOf(live.execution), await statusOf(paper.execution)]).toEqual(['open', 'closed']);
    });
  });

  describe('only inside the wallet that holds them', () => {
    it('does not close a live position with no stop when the stop of a paper wallet is crossed', async () => {
      const paper = await openLongOn('paper futures', { stopLoss: NEAR_STOP });
      const live = await openLongOn('live futures', {});

      await tickArrives(PRICE_PAST_THE_NEAR_STOP);

      expect(exchange.orders).toEqual([]);
      expect(await statusOf(live.execution)).toBe('open');
      expect(await statusOf(paper.execution)).toBe('closed');
    });

    it('closes a live position that stores a stop without a stop order only at its own stop', async () => {
      await openLongOn('paper futures', { stopLoss: NEAR_STOP });
      const live = await openLongOn('live futures', { stopLoss: FAR_STOP });

      await tickArrives(PRICE_PAST_THE_NEAR_STOP);
      const ordersAtThePaperStop = [...exchange.orders];
      const statusAtThePaperStop = await statusOf(live.execution);
      await tickArrives(PRICE_PAST_THE_FAR_STOP);

      expect(ordersAtThePaperStop).toEqual([]);
      expect(statusAtThePaperStop).toBe('open');
      expect(exchange.orders).toEqual([marketCloseOf(live.wallet)]);
      expect(await statusOf(live.execution)).toBe('closed');
    });

    it('does not close a live position with no target when the target of a paper wallet is crossed', async () => {
      const paper = await openLongOn('paper futures', { takeProfit: NEAR_TARGET });
      const live = await openLongOn('live futures', {});

      await tickArrives(PRICE_PAST_THE_NEAR_TARGET);

      expect(exchange.orders).toEqual([]);
      expect(await statusOf(live.execution)).toBe('open');
      expect(await statusOf(paper.execution)).toBe('closed');
    });

    it('closes a live position that stores a target without a target order only at its own target', async () => {
      await openLongOn('paper futures', { takeProfit: NEAR_TARGET });
      const live = await openLongOn('live futures', { takeProfit: FAR_TARGET });

      await tickArrives(PRICE_PAST_THE_NEAR_TARGET);
      const ordersAtThePaperTarget = [...exchange.orders];
      const statusAtThePaperTarget = await statusOf(live.execution);
      await tickArrives(PRICE_PAST_THE_FAR_TARGET);

      expect(ordersAtThePaperTarget).toEqual([]);
      expect(statusAtThePaperTarget).toBe('open');
      expect(exchange.orders).toEqual([marketCloseOf(live.wallet)]);
      expect(await statusOf(live.execution)).toBe('closed');
    });

    it.each([
      { owners: 'one user', sameUser: true },
      { owners: 'two users', sameUser: false },
    ])('closes two paper wallets of $owners each at its own stop', async ({ sameUser }) => {
      const firstUserId = await newUserId();
      const near = await openLongOn('paper futures', { stopLoss: NEAR_STOP }, firstUserId);
      const far = await openLongOn('paper futures', { stopLoss: FAR_STOP }, sameUser ? firstUserId : undefined);

      await tickArrives(PRICE_PAST_THE_NEAR_STOP);
      const statusesAtTheNearStop = [await statusOf(near.execution), await statusOf(far.execution)];
      await tickArrives(PRICE_PAST_THE_FAR_STOP);

      expect(statusesAtTheNearStop).toEqual(['closed', 'open']);
      expect(await statusOf(far.execution)).toBe('closed');
    });

    it.each([
      { level: 'stop', near: { stopLoss: NEAR_STOP }, far: { stopLoss: FAR_STOP }, price: PRICE_PAST_THE_NEAR_STOP },
      { level: 'target', near: { takeProfit: NEAR_TARGET }, far: { takeProfit: FAR_TARGET }, price: PRICE_PAST_THE_NEAR_TARGET },
    ])('closes two executions of one wallet together at the tightest $level', async ({ near, far, price }) => {
      const first = await openLongOn('paper futures', near);
      const second = await addLongTo(first.wallet, far);

      await tickArrives(price);

      expect([await statusOf(first.execution), await statusOf(second)]).toEqual(['closed', 'closed']);
    });

    it('does not close the short of a wallet at the stop of its long', async () => {
      const long = await openLongOn('paper futures', { stopLoss: NEAR_STOP });
      const short = await addPositionTo(long.wallet, 'SHORT', {});

      await tickArrives(PRICE_PAST_THE_NEAR_STOP);

      expect([await statusOf(long.execution), await statusOf(short)]).toEqual(['closed', 'open']);
    });
  });
});
