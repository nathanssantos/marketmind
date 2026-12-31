import { resolveTrailingActivationPrice } from '@marketmind/utils';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { autoTradingConfig, klines, priceCache as storedPrices, symbolTrailingStopOverrides, tradeExecutions } from '../../db/schema';
import { priceCache as livePrices } from '../../services/market-data/price-cache';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop-service';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class StubClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
  }
  return { ...actual, USDMClient: StubClient, MainClient: StubClient };
});

const SYMBOL = 'BTCUSDT';
const PRICE_ROW = `${SYMBOL}_FUTURES`;
const QUANTITY = '0.1';
const TICK = 0.01;
const FIRST_ENTRY = 50_000;
const SECOND_ENTRY = 52_000;
const INITIAL_STOP = 49_000;
const CLICKED_PRICE = 55_123.45;
const CLICK_WITH_MORE_DECIMALS_THAN_STORED = 55_123.123456789;
const STORED_PRICE_OF_THAT_CLICK = 55_123.12345679;
const ONE_STORED_STEP_BELOW_THAT_CLICK = 55_123.12345678;
const NEXT_CLICKED_PRICE = 57_000;
const ENTRY_ABOVE_THE_CLICK = 60_000;
const STOP_ABOVE_THE_CLICK = 59_000;
const PRICE_IN_SMALL_PROFIT = 60_500;
const SHORT_CLICKED_PRICE = 45_000;
const OLD_RATIO = '1.1000';
const TYPED_AUTOMATIC_LEVEL = '0.7000';
const KLINE_INTERVAL = '30m';
const KLINE_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const KLINE_HALF_RANGE = 0.1;
const FIRST_ENTRY_AGE_MS = 10 * TIME_MS.HOUR;
const CLICK_AGE_MS = 9 * TIME_MS.HOUR;
const SECOND_ENTRY_AGE_MS = 8 * TIME_MS.HOUR;

type Caller = ReturnType<typeof createAuthenticatedCaller>;
type SymbolConfigInput = Omit<Parameters<Caller['trading']['updateSymbolTrailingConfig']>[0], 'walletId' | 'symbol'>;

interface TradingAccount {
  caller: Caller;
  walletId: string;
  userId: string;
}

const openAccount = async (): Promise<TradingAccount> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const caller = createAuthenticatedCaller(user, session);
  await caller.autoTrading.getConfig({ walletId: wallet.id });
  return { caller, walletId: wallet.id, userId: user.id };
};

const openEntriesOf = ({ walletId }: TradingAccount) =>
  getTestDatabase()
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open')))
    .orderBy(asc(tradeExecutions.openedAt));

const buyAt = async (account: TradingAccount, price: number, stopLoss: number): Promise<string> => {
  const idsBefore = (await openEntriesOf(account)).map((entry) => entry.id);
  livePrices.updateFromWebSocket(SYMBOL, 'FUTURES', price);
  await account.caller.trading.createOrder({
    walletId: account.walletId, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'MARKET', quantity: QUANTITY, stopLoss: String(stopLoss),
  });
  const opened = (await openEntriesOf(account)).find((entry) => !idsBefore.includes(entry.id));
  if (!opened) throw new Error('The order opened no entry');
  return opened.id;
};

const openSeparateEntryAt = async ({ userId, walletId }: TradingAccount, price: number, stopLoss: number): Promise<string> => {
  const entry = await createTestTradeExecution({ userId, walletId, symbol: SYMBOL, entryPrice: String(price), quantity: QUANTITY, stopLoss: String(stopLoss) });
  return entry.id;
};

const sellOneEntryAt = async (account: TradingAccount, price: number): Promise<void> => {
  livePrices.updateFromWebSocket(SYMBOL, 'FUTURES', price);
  await account.caller.trading.createOrder({
    walletId: account.walletId, symbol: SYMBOL, marketType: 'FUTURES', side: 'SELL', type: 'MARKET', quantity: QUANTITY, reduceOnly: true,
  });
};

const setSymbolTrailing = ({ caller, walletId }: TradingAccount, fields: SymbolConfigInput) =>
  caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: true, ...fields });

const clickOnTheChartAt = (account: TradingAccount, price: number) =>
  setSymbolTrailing(account, { trailingActivationModeLong: 'manual', trailingActivationPriceLong: String(price) });

const symbolConfigOf = async ({ caller, walletId }: TradingAccount) => {
  const config = await caller.trading.getSymbolTrailingConfig({ walletId, symbol: SYMBOL });
  if (!config) throw new Error('The symbol has no own config');
  return config;
};

const longPlacementOf = async (account: TradingAccount) => {
  const config = await symbolConfigOf(account);
  return {
    mode: config.trailingActivationModeLong,
    price: config.trailingActivationPriceLong === null ? null : parseFloat(config.trailingActivationPriceLong),
    activated: config.manualTrailingActivatedLong,
  };
};

const BACK_TO_AUTOMATIC = { mode: null, price: null, activated: false };

const age = async (executionId: string, ageMs: number): Promise<void> => {
  await getTestDatabase().update(tradeExecutions).set({ openedAt: new Date(Date.now() - ageMs) }).where(eq(tradeExecutions.id, executionId));
};

const ageTheClick = async ({ walletId }: TradingAccount): Promise<void> => {
  await getTestDatabase()
    .update(symbolTrailingStopOverrides)
    .set({ trailingActivationSetAtLong: new Date(Date.now() - CLICK_AGE_MS) })
    .where(eq(symbolTrailingStopOverrides.walletId, walletId));
};

const seedKlinesAt = async (price: number): Promise<void> => {
  const now = Date.now();
  await getTestDatabase().insert(klines).values(
    Array.from({ length: SEEDED_KLINES }, (_, index) => {
      const openTime = now - (SEEDED_KLINES - index) * KLINE_INTERVAL_MS;
      return {
        symbol: SYMBOL,
        interval: KLINE_INTERVAL,
        marketType: 'FUTURES' as const,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + KLINE_INTERVAL_MS - 1),
        open: String(price),
        high: String(price + KLINE_HALF_RANGE),
        low: String(price - KLINE_HALF_RANGE),
        close: String(price),
        volume: '1000',
      };
    }),
  );
};

const runPassAt = async (price: number): Promise<string[]> => {
  const timestamp = new Date();
  await getTestDatabase()
    .insert(storedPrices)
    .values({ symbol: PRICE_ROW, price: String(price), timestamp })
    .onConflictDoUpdate({ target: storedPrices.symbol, set: { price: String(price), timestamp } });
  return (await trailingStopService.updateTrailingStops()).map((update) => update.executionId).sort();
};

const stopOf = async (executionId: string): Promise<number> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored?.stopLoss) throw new Error(`Entry ${executionId} has no stop`);
  return parseFloat(stored.stopLoss);
};

const linesTheChartDraws = async (account: TradingAccount): Promise<Array<number | null>> => {
  const symbolConfig = await symbolConfigOf(account);
  const [walletConfig] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, account.walletId)).limit(1);
  return (await openEntriesOf(account)).map((entry) =>
    resolveTrailingActivationPrice({
      execution: {
        setupType: entry.setupType,
        side: entry.side,
        entryPrice: parseFloat(entry.entryPrice),
        takeProfit: entry.takeProfit === null ? null : parseFloat(entry.takeProfit),
        fibonacciProjection: null,
      },
      symbolConfig,
      walletConfig: walletConfig ?? null,
    }),
  );
};

const openTwoAgedEntriesAroundAClick = async () => {
  const account = await openAccount();
  const first = await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
  await age(first, FIRST_ENTRY_AGE_MS);
  await clickOnTheChartAt(account, CLICKED_PRICE);
  await ageTheClick(account);
  const second = await openSeparateEntryAt(account, SECOND_ENTRY, INITIAL_STOP);
  await age(second, SECOND_ENTRY_AGE_MS);
  await seedKlinesAt(SECOND_ENTRY);
  return { account, entries: [first, second].sort() };
};

describe('trailing started from a price clicked on the chart', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  describe('while the position is open', () => {
    it('starts every entry of the side at the clicked price, also one added after the click', async () => {
      const { account, entries } = await openTwoAgedEntriesAroundAClick();

      const lines = await linesTheChartDraws(account);
      const movedOneTickBefore = await runPassAt(CLICKED_PRICE - TICK);
      const placementOneTickBefore = await longPlacementOf(account);
      await runPassAt(CLICKED_PRICE);
      const placementAtThePrice = await longPlacementOf(account);
      await runPassAt(CLICKED_PRICE);

      expect(lines).toEqual([CLICKED_PRICE, CLICKED_PRICE]);
      expect(movedOneTickBefore).toEqual([]);
      expect(placementOneTickBefore).toEqual({ mode: 'manual', price: CLICKED_PRICE, activated: false });
      expect(placementAtThePrice).toEqual({ mode: 'manual', price: CLICKED_PRICE, activated: true });
      for (const entry of entries) expect(await stopOf(entry)).toBeGreaterThan(INITIAL_STOP);
    });

    it('rounds a click to the decimals it stores, and the config, the lines and the pass all use the stored price', async () => {
      const account = await openAccount();
      const entry = await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await age(entry, FIRST_ENTRY_AGE_MS);
      await seedKlinesAt(FIRST_ENTRY);

      const answered = await clickOnTheChartAt(account, CLICK_WITH_MORE_DECIMALS_THAN_STORED);
      const placement = await longPlacementOf(account);
      const lines = await linesTheChartDraws(account);
      await runPassAt(ONE_STORED_STEP_BELOW_THAT_CLICK);
      const activatedOneStepBelow = (await longPlacementOf(account)).activated;
      await runPassAt(STORED_PRICE_OF_THAT_CLICK);

      expect(parseFloat(answered.trailingActivationPriceLong ?? '0')).toBe(STORED_PRICE_OF_THAT_CLICK);
      expect(placement.price).toBe(STORED_PRICE_OF_THAT_CLICK);
      expect(lines).toEqual([STORED_PRICE_OF_THAT_CLICK]);
      expect(activatedOneStepBelow).toBe(false);
      expect((await longPlacementOf(account)).activated).toBe(true);
    });

    it('keeps the clicked price when an add is followed by a reduction that closes the oldest entry', async () => {
      const account = await openAccount();
      const first = await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await clickOnTheChartAt(account, CLICKED_PRICE);
      const second = await openSeparateEntryAt(account, SECOND_ENTRY, INITIAL_STOP);

      await sellOneEntryAt(account, SECOND_ENTRY);

      expect((await openEntriesOf(account)).map((entry) => entry.id)).toEqual([second]);
      expect(first).not.toBe(second);
      expect(await longPlacementOf(account)).toEqual({ mode: 'manual', price: CLICKED_PRICE, activated: false });
    });

    it('waits for the new price after a new click, and leaves the stop where trailing had moved it', async () => {
      const { account, entries } = await openTwoAgedEntriesAroundAClick();
      await runPassAt(CLICKED_PRICE);
      await runPassAt(CLICKED_PRICE);
      const stopsMoved = await Promise.all(entries.map(stopOf));

      await clickOnTheChartAt(account, NEXT_CLICKED_PRICE);
      const placement = await longPlacementOf(account);
      const movedBeforeTheNewPrice = await runPassAt(NEXT_CLICKED_PRICE - TICK);

      expect(placement).toEqual({ mode: 'manual', price: NEXT_CLICKED_PRICE, activated: false });
      expect(await linesTheChartDraws(account)).toEqual([NEXT_CLICKED_PRICE, NEXT_CLICKED_PRICE]);
      expect(movedBeforeTheNewPrice).toEqual([]);
      expect(await Promise.all(entries.map(stopOf))).toEqual(stopsMoved);
      for (const stop of stopsMoved) expect(stop).toBeGreaterThan(INITIAL_STOP);
    });

    it('keeps the clicked price when an add merges into the open entry', async () => {
      const account = await openAccount();
      const entry = await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await clickOnTheChartAt(account, CLICKED_PRICE);

      livePrices.updateFromWebSocket(SYMBOL, 'FUTURES', SECOND_ENTRY);
      await account.caller.trading.createOrder({
        walletId: account.walletId, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'MARKET', quantity: QUANTITY,
      });

      const entries = await openEntriesOf(account);
      expect(entries.map(({ id }) => id)).toEqual([entry]);
      expect(parseFloat(entries[0]?.entryPrice ?? '0')).toBe((FIRST_ENTRY + SECOND_ENTRY) / 2);
      expect(await longPlacementOf(account)).toEqual({ mode: 'manual', price: CLICKED_PRICE, activated: false });
      expect(await linesTheChartDraws(account)).toEqual([CLICKED_PRICE]);
    });

    it('drops the clicked price when the side is switched to automatic', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await clickOnTheChartAt(account, CLICKED_PRICE);

      await setSymbolTrailing(account, { trailingActivationModeLong: 'auto' });
      await setSymbolTrailing(account, { trailingActivationModeLong: 'manual' });

      expect(await longPlacementOf(account)).toEqual({ mode: 'manual', price: null, activated: false });
    });

    it('keeps the clicked price when another setting of the symbol changes', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await clickOnTheChartAt(account, CLICKED_PRICE);

      await setSymbolTrailing(account, { trailingActivationModeLong: 'manual', trailingDistancePercentLong: '0.5' });

      expect(await longPlacementOf(account)).toEqual({ mode: 'manual', price: CLICKED_PRICE, activated: false });
    });

    it('leaves the other side alone', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await setSymbolTrailing(account, { trailingActivationModeShort: 'manual', trailingActivationPriceShort: String(SHORT_CLICKED_PRICE) });

      await clickOnTheChartAt(account, CLICKED_PRICE);

      const config = await symbolConfigOf(account);
      expect(config.trailingActivationModeShort).toBe('manual');
      expect(parseFloat(config.trailingActivationPriceShort ?? '0')).toBe(SHORT_CLICKED_PRICE);
    });

    it.each(['0', '-1', 'banana', '', '0.000000001'])('refuses "%s" as a price and writes nothing', async (price) => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);

      await expect(setSymbolTrailing(account, { trailingActivationModeLong: 'manual', trailingActivationPriceLong: price })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: `The trailing activation price must be positive with up to 8 decimals, received "${price}"`,
      });

      expect(await account.caller.trading.getSymbolTrailingConfig({ walletId: account.walletId, symbol: SYMBOL })).toBeNull();
    });
  });

  describe('once the position closed', () => {
    it('goes back to the automatic mode of the wallet', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await clickOnTheChartAt(account, CLICKED_PRICE);

      await sellOneEntryAt(account, FIRST_ENTRY);

      expect(await openEntriesOf(account)).toEqual([]);
      expect(await longPlacementOf(account)).toEqual(BACK_TO_AUTOMATIC);
    });

    it('does not trail the next position, although it opened past the clicked price and trailing had started', async () => {
      const account = await openAccount();
      const first = await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await age(first, FIRST_ENTRY_AGE_MS);
      await clickOnTheChartAt(account, CLICKED_PRICE);
      await seedKlinesAt(ENTRY_ABOVE_THE_CLICK);
      await runPassAt(CLICKED_PRICE);
      const placementWhileOpen = await longPlacementOf(account);
      await sellOneEntryAt(account, CLICKED_PRICE);
      const next = await buyAt(account, ENTRY_ABOVE_THE_CLICK, STOP_ABOVE_THE_CLICK);
      const placementOfTheNext = await longPlacementOf(account);
      await getTestDatabase().update(tradeExecutions).set({ closedAt: new Date(Date.now() - CLICK_AGE_MS) }).where(eq(tradeExecutions.id, first));
      await getTestDatabase()
        .update(symbolTrailingStopOverrides)
        .set({ trailingActivationSetAtLong: new Date(Date.now() - CLICK_AGE_MS - TIME_MS.MINUTE) })
        .where(eq(symbolTrailingStopOverrides.walletId, account.walletId));
      await age(next, SECOND_ENTRY_AGE_MS);

      const moved = await runPassAt(PRICE_IN_SMALL_PROFIT);

      expect(placementWhileOpen.activated).toBe(true);
      expect(placementOfTheNext).toEqual(BACK_TO_AUTOMATIC);
      expect(moved).toEqual([]);
      expect(await stopOf(next)).toBe(STOP_ABOVE_THE_CLICK);
      expect(await linesTheChartDraws(account)).toEqual([null]);
    });

    it('stays dropped when another setting of the symbol is saved afterwards', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await clickOnTheChartAt(account, CLICKED_PRICE);
      await sellOneEntryAt(account, FIRST_ENTRY);

      await setSymbolTrailing(account, { trailingDistancePercentLong: '0.5' });
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);

      expect(await longPlacementOf(account)).toEqual(BACK_TO_AUTOMATIC);
    });
  });

  describe('manual mode chosen by hand after the position closed', () => {
    it('is kept, without the price of the closed position', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await clickOnTheChartAt(account, CLICKED_PRICE);
      await sellOneEntryAt(account, FIRST_ENTRY);

      await setSymbolTrailing(account, { trailingActivationModeLong: 'manual' });

      expect(await longPlacementOf(account)).toEqual({ mode: 'manual', price: null, activated: false });
    });
  });

  describe('trailing switched on at once with no position open', () => {
    it('holds for the next position and not for the one after it', async () => {
      const account = await openAccount();
      await setSymbolTrailing(account, { trailingActivationModeLong: 'manual', manualTrailingActivatedLong: true });
      const beforeAnyPosition = await longPlacementOf(account);

      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      const onTheNextPosition = await longPlacementOf(account);
      await sellOneEntryAt(account, FIRST_ENTRY);
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);

      expect(beforeAnyPosition.activated).toBe(true);
      expect(onTheNextPosition.activated).toBe(true);
      expect(await longPlacementOf(account)).toEqual({ mode: 'manual', price: null, activated: false });
    });
  });

  describe('the automatic level stored for the symbol', () => {
    it('is kept by a click', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await setSymbolTrailing(account, { trailingActivationPercentLong: TYPED_AUTOMATIC_LEVEL });

      await clickOnTheChartAt(account, CLICKED_PRICE);

      expect((await symbolConfigOf(account)).trailingActivationPercentLong).toBe(TYPED_AUTOMATIC_LEVEL);
    });

    it('is cleared by a click when it holds the ratio of a click made before prices were stored', async () => {
      const account = await openAccount();
      await buyAt(account, FIRST_ENTRY, INITIAL_STOP);
      await setSymbolTrailing(account, { trailingActivationModeLong: 'manual', trailingActivationPercentLong: OLD_RATIO });

      await clickOnTheChartAt(account, CLICKED_PRICE);

      expect((await symbolConfigOf(account)).trailingActivationPercentLong).toBeNull();
    });
  });
});
