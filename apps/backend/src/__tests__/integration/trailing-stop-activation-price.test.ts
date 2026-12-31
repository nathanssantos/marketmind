import type { PositionSide } from '@marketmind/types';
import { resolveTrailingActivationPrice } from '@marketmind/utils';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { autoTradingConfig, klines, priceCache as storedPrices, symbolTrailingStopOverrides, tradeExecutions } from '../../db/schema';
import { priceCache as livePrices } from '../../services/market-data/price-cache';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop-service';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  class StubClient {
    setTimeOffset() {}
    getTimeOffset() { return 0; }
  }
  return { ...actual, USDMClient: StubClient, MainClient: StubClient };
});

const SYMBOL = 'BTCUSDT';
const PRICE_CACHE_KEY = `${SYMBOL}_FUTURES`;
const QUANTITY = '0.1';
const TICK = 0.01;
const ENTRY_PRICE = 50_000;
const KLINE_INTERVAL = '30m';
const KLINE_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const KLINE_HALF_RANGE = 0.1;
const POSITION_AGE_MS = 10 * TIME_MS.HOUR;

const LONG_STOP = 49_000;
const LONG_TAKE_PROFIT = 60_000;
const LONG_PRICE_AT_THE_WALLET_LEVEL = 59_000;
const LONG_MANUAL_RATIO = '1.25';
const LONG_PRICE_AT_THE_MANUAL_RATIO = 62_500;
const LONG_PRICE_IN_SMALL_PROFIT = 50_500;

const SHORT_STOP = 51_000;
const SHORT_TAKE_PROFIT = 40_000;
const SHORT_PRICE_AT_THE_DEFAULT_LEVEL = 41_000;
const OLD_FACTORY_SHORT_LEVEL = '1.272';
const SHORT_PRICE_AT_THE_OLD_FACTORY_LEVEL = 37_280;
const SHORT_MANUAL_RATIO = '0.75';
const SHORT_PRICE_AT_THE_MANUAL_RATIO = 37_500;
const SHORT_PRICE_IN_SMALL_PROFIT = 49_500;

type Caller = ReturnType<typeof createAuthenticatedCaller>;

interface TradingAccount {
  caller: Caller;
  walletId: string;
}

interface OpenedPosition {
  account: TradingAccount;
  executionId: string;
  initialStop: number;
}

const openAccount = async (): Promise<TradingAccount> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const caller = createAuthenticatedCaller(user, session);
  await caller.autoTrading.getConfig({ walletId: wallet.id });
  return { caller, walletId: wallet.id };
};

const seedKlinesAtEntry = async (): Promise<void> => {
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
        open: String(ENTRY_PRICE),
        high: String(ENTRY_PRICE + KLINE_HALF_RANGE),
        low: String(ENTRY_PRICE - KLINE_HALF_RANGE),
        close: String(ENTRY_PRICE),
        volume: '1000',
      };
    }),
  );
};

const openPositionFromTicket = async (side: PositionSide, takeProfit: number | null): Promise<OpenedPosition> => {
  const account = await openAccount();
  const initialStop = side === 'LONG' ? LONG_STOP : SHORT_STOP;
  livePrices.updateFromWebSocket(SYMBOL, 'FUTURES', ENTRY_PRICE);
  await account.caller.trading.createOrder({
    walletId: account.walletId,
    symbol: SYMBOL,
    marketType: 'FUTURES',
    side: side === 'LONG' ? 'BUY' : 'SELL',
    type: 'MARKET',
    quantity: QUANTITY,
    stopLoss: String(initialStop),
    ...(takeProfit === null ? {} : { takeProfit: String(takeProfit) }),
  });
  const db = getTestDatabase();
  const [execution] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.walletId, account.walletId));
  if (!execution) throw new Error('The ticket order opened no position');
  await db.update(tradeExecutions).set({ openedAt: new Date(Date.now() - POSITION_AGE_MS) }).where(eq(tradeExecutions.id, execution.id));
  await seedKlinesAtEntry();
  return { account, executionId: execution.id, initialStop };
};

const setSymbolTrailing = ({ caller, walletId }: TradingAccount, fields: Omit<Parameters<Caller['trading']['updateSymbolTrailingConfig']>[0], 'walletId' | 'symbol'>) =>
  caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: true, ...fields });

const moveMarketTo = async (price: number): Promise<void> => {
  const timestamp = new Date();
  await getTestDatabase()
    .insert(storedPrices)
    .values({ symbol: PRICE_CACHE_KEY, price: String(price), timestamp })
    .onConflictDoUpdate({ target: storedPrices.symbol, set: { price: String(price), timestamp } });
};

const stopMovedByAPassAt = async (price: number, { executionId, initialStop }: OpenedPosition): Promise<boolean> => {
  await moveMarketTo(price);
  await trailingStopService.updateTrailingStops();
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored.stopLoss === null || parseFloat(stored.stopLoss) !== initialStop;
};

const storedSymbolConfigOf = async (walletId: string) => {
  const [stored] = await getTestDatabase()
    .select()
    .from(symbolTrailingStopOverrides)
    .where(and(eq(symbolTrailingStopOverrides.walletId, walletId), eq(symbolTrailingStopOverrides.symbol, SYMBOL)))
    .limit(1);
  return stored ?? null;
};

const symbolActivatedByHand = async ({ walletId }: TradingAccount, side: PositionSide): Promise<boolean> => {
  const stored = await storedSymbolConfigOf(walletId);
  return (side === 'LONG' ? stored?.manualTrailingActivatedLong : stored?.manualTrailingActivatedShort) ?? false;
};

const priceTheChartDrawsFor = async ({ account, executionId }: OpenedPosition): Promise<number | null> => {
  const db = getTestDatabase();
  const [execution] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  const [walletConfig] = await db.select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, account.walletId)).limit(1);
  return resolveTrailingActivationPrice({
    execution: {
      setupType: execution.setupType,
      side: execution.side,
      entryPrice: parseFloat(execution.entryPrice),
      takeProfit: execution.takeProfit === null ? null : parseFloat(execution.takeProfit),
      fibonacciProjection: null,
    },
    symbolConfig: await storedSymbolConfigOf(account.walletId),
    walletConfig: walletConfig ?? null,
  });
};

describe('price at which the trailing stop pass starts moving the stop, and the price the chart draws', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  describe('in automatic mode with a take profit', () => {
    it('starts a LONG at the wallet level of the way to the take profit', async () => {
      const position = await openPositionFromTicket('LONG', LONG_TAKE_PROFIT);
      await setSymbolTrailing(position.account, {});
      const chartPrice = await priceTheChartDrawsFor(position);

      const movedOneTickBefore = await stopMovedByAPassAt(LONG_PRICE_AT_THE_WALLET_LEVEL - TICK, position);
      const movedAtThePrice = await stopMovedByAPassAt(LONG_PRICE_AT_THE_WALLET_LEVEL, position);

      expect(chartPrice).toBe(LONG_PRICE_AT_THE_WALLET_LEVEL);
      expect(movedOneTickBefore).toBe(false);
      expect(movedAtThePrice).toBe(true);
    });

    it('starts a SHORT on the default wallet level at 90% of the way to the take profit, before the take profit', async () => {
      const position = await openPositionFromTicket('SHORT', SHORT_TAKE_PROFIT);
      await setSymbolTrailing(position.account, {});
      const chartPrice = await priceTheChartDrawsFor(position);

      const movedOneTickBefore = await stopMovedByAPassAt(SHORT_PRICE_AT_THE_DEFAULT_LEVEL + TICK, position);
      const movedAtThePrice = await stopMovedByAPassAt(SHORT_PRICE_AT_THE_DEFAULT_LEVEL, position);

      expect(chartPrice).toBe(SHORT_PRICE_AT_THE_DEFAULT_LEVEL);
      expect(chartPrice).toBeGreaterThan(SHORT_TAKE_PROFIT);
      expect(movedOneTickBefore).toBe(false);
      expect(movedAtThePrice).toBe(true);
    });

    it('starts a SHORT whose wallet keeps the 1.272 level at 127.2% of the way, beyond the take profit', async () => {
      const position = await openPositionFromTicket('SHORT', SHORT_TAKE_PROFIT);
      await setSymbolTrailing(position.account, {});
      await position.account.caller.autoTrading.updateConfig({
        walletId: position.account.walletId,
        trailingActivationPercentShort: OLD_FACTORY_SHORT_LEVEL,
      });
      const chartPrice = await priceTheChartDrawsFor(position);

      const movedOneTickBefore = await stopMovedByAPassAt(SHORT_PRICE_AT_THE_OLD_FACTORY_LEVEL + TICK, position);
      const movedAtThePrice = await stopMovedByAPassAt(SHORT_PRICE_AT_THE_OLD_FACTORY_LEVEL, position);

      expect(chartPrice).toBe(SHORT_PRICE_AT_THE_OLD_FACTORY_LEVEL);
      expect(chartPrice).toBeLessThan(SHORT_TAKE_PROFIT);
      expect(movedOneTickBefore).toBe(false);
      expect(movedAtThePrice).toBe(true);
    });
  });

  describe('in automatic mode without a take profit', () => {
    it('never starts a LONG', async () => {
      const position = await openPositionFromTicket('LONG', null);
      await setSymbolTrailing(position.account, {});

      expect(await priceTheChartDrawsFor(position)).toBeNull();
      expect(await stopMovedByAPassAt(LONG_TAKE_PROFIT, position)).toBe(false);
    });

    it('never starts a SHORT', async () => {
      const position = await openPositionFromTicket('SHORT', null);
      await setSymbolTrailing(position.account, {});

      expect(await priceTheChartDrawsFor(position)).toBeNull();
      expect(await stopMovedByAPassAt(SHORT_TAKE_PROFIT, position)).toBe(false);
    });
  });

  describe('in manual mode before the symbol is activated', () => {
    it('activates a LONG when the price reaches the entry times the symbol ratio', async () => {
      const position = await openPositionFromTicket('LONG', null);
      await setSymbolTrailing(position.account, { trailingActivationModeLong: 'manual', trailingActivationPercentLong: LONG_MANUAL_RATIO });
      const chartPrice = await priceTheChartDrawsFor(position);

      const movedOneTickBefore = await stopMovedByAPassAt(LONG_PRICE_AT_THE_MANUAL_RATIO - TICK, position);
      const activatedOneTickBefore = await symbolActivatedByHand(position.account, 'LONG');
      await stopMovedByAPassAt(LONG_PRICE_AT_THE_MANUAL_RATIO, position);
      const activatedAtThePrice = await symbolActivatedByHand(position.account, 'LONG');
      const movedOnTheNextPass = await stopMovedByAPassAt(LONG_PRICE_AT_THE_MANUAL_RATIO, position);

      expect(chartPrice).toBe(LONG_PRICE_AT_THE_MANUAL_RATIO);
      expect(await priceTheChartDrawsFor(position)).toBeNull();
      expect(movedOneTickBefore).toBe(false);
      expect(activatedOneTickBefore).toBe(false);
      expect(activatedAtThePrice).toBe(true);
      expect(movedOnTheNextPass).toBe(true);
    });

    it('activates a SHORT when the price reaches the entry times the symbol ratio', async () => {
      const position = await openPositionFromTicket('SHORT', null);
      await setSymbolTrailing(position.account, { trailingActivationModeShort: 'manual', trailingActivationPercentShort: SHORT_MANUAL_RATIO });
      const chartPrice = await priceTheChartDrawsFor(position);

      const movedOneTickBefore = await stopMovedByAPassAt(SHORT_PRICE_AT_THE_MANUAL_RATIO + TICK, position);
      const activatedOneTickBefore = await symbolActivatedByHand(position.account, 'SHORT');
      await stopMovedByAPassAt(SHORT_PRICE_AT_THE_MANUAL_RATIO, position);
      const activatedAtThePrice = await symbolActivatedByHand(position.account, 'SHORT');
      const movedOnTheNextPass = await stopMovedByAPassAt(SHORT_PRICE_AT_THE_MANUAL_RATIO, position);

      expect(chartPrice).toBe(SHORT_PRICE_AT_THE_MANUAL_RATIO);
      expect(await priceTheChartDrawsFor(position)).toBeNull();
      expect(movedOneTickBefore).toBe(false);
      expect(activatedOneTickBefore).toBe(false);
      expect(activatedAtThePrice).toBe(true);
      expect(movedOnTheNextPass).toBe(true);
    });

    it('never starts a LONG whose symbol stores no ratio', async () => {
      const position = await openPositionFromTicket('LONG', LONG_TAKE_PROFIT);
      await setSymbolTrailing(position.account, { trailingActivationModeLong: 'manual' });

      expect(await priceTheChartDrawsFor(position)).toBeNull();
      expect(await stopMovedByAPassAt(LONG_TAKE_PROFIT, position)).toBe(false);
      expect(await symbolActivatedByHand(position.account, 'LONG')).toBe(false);
    });
  });

  describe('in manual mode once the symbol is activated', () => {
    it('moves the stop of a LONG at a small profit, with no take profit', async () => {
      const position = await openPositionFromTicket('LONG', null);
      await setSymbolTrailing(position.account, { trailingActivationModeLong: 'manual', trailingActivationPercentLong: LONG_MANUAL_RATIO, manualTrailingActivatedLong: true });

      expect(await priceTheChartDrawsFor(position)).toBeNull();
      expect(await stopMovedByAPassAt(LONG_PRICE_IN_SMALL_PROFIT, position)).toBe(true);
    });

    it('moves the stop of a SHORT at a small profit, with no take profit', async () => {
      const position = await openPositionFromTicket('SHORT', null);
      await setSymbolTrailing(position.account, { trailingActivationModeShort: 'manual', trailingActivationPercentShort: SHORT_MANUAL_RATIO, manualTrailingActivatedShort: true });

      expect(await priceTheChartDrawsFor(position)).toBeNull();
      expect(await stopMovedByAPassAt(SHORT_PRICE_IN_SMALL_PROFIT, position)).toBe(true);
    });
  });
});
