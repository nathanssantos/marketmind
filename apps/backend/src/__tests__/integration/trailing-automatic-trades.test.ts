import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TIME_MS } from '../../constants';
import {
  autoTradingConfig,
  klines,
  priceCache,
  symbolTrailingStopOverrides,
  tradeExecutions,
  tradingProfiles,
  type NewAutoTradingConfig,
  type NewSymbolTrailingStopOverride,
  type NewTradingProfileRow,
} from '../../db/schema';
import { trailingStopService } from '../../services/trailing-stop';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import {
  createAuthenticatedUser,
  createTestActiveWatcher,
  createTestAutoTradingConfig,
  createTestTradeExecution,
  createTestTradingProfile,
  createTestWallet,
} from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = 100;
const INITIAL_STOP = 95;
const TAKE_PROFIT = '120';
const MARKET_PRICE = 119;
const ENTRY_INTERVAL = '1m';
const OTHER_INTERVAL = '5m';
const TRAILING_INTERVAL = '30m';
const TRAILING_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const TRADE_AGE_MS = 10 * TIME_MS.HOUR;
const AVERAGE_TRUE_RANGE = 4;
const FIXED_ATR_MULTIPLIER = 2;
const ADAPTIVE_ATR_MULTIPLIER = 3.5;
const PRICE_DECIMALS = 6;

const NARROW_DISTANCE = '0.1';
const NARROWER_DISTANCE = '0.05';
const WIDE_DISTANCE = '0.95';
const STOP_AT_NARROW_DISTANCE = 117.1;
const STOP_AT_NARROWER_DISTANCE = 118.05;
const STOP_AT_FIXED_ATR = MARKET_PRICE - FIXED_ATR_MULTIPLIER * AVERAGE_TRUE_RANGE;
const STOP_AT_ADAPTIVE_ATR = MARKET_PRICE - ADAPTIVE_ATR_MULTIPLIER * AVERAGE_TRUE_RANGE;

const DEFAULT_OFFSET = '0.002';
const DEFAULT_DISTANCE = '0.6';
const REFERENCE_ATR_RATIO = 0.005;
const OFFSET_AT_MARKET_VOLATILITY = (0.002 * (AVERAGE_TRUE_RANGE / MARKET_PRICE)) / REFERENCE_ATR_RATIO;

const SMALL_TARGET = { price: 100.285, averageTrueRange: 0.3, takeProfit: '100.3', stopLoss: 99.7 } as const;
const SMALL_TARGET_TRAILING_FLOOR = 100.114;
const SMALL_TARGET_STOP_PAST_FEES = 100.10005;
const SMALL_TARGET_STOP_AT_FIXED_OFFSET = 99.913772;

interface Market {
  price: number;
  averageTrueRange: number;
}

const DEFAULT_MARKET: Market = { price: MARKET_PRICE, averageTrueRange: AVERAGE_TRUE_RANGE };

interface TradeOptions {
  stopLoss?: number;
  takeProfit?: string;
  wallet?: Partial<NewAutoTradingConfig>;
  profile?: Partial<NewTradingProfileRow>;
  symbolConfig?: Partial<NewSymbolTrailingStopOverride>;
  openedByHand?: boolean;
  watchedInterval?: string;
}

const WALLET_WITH_NO_OFFSET: Partial<NewAutoTradingConfig> = { trailingStopOffsetPercent: '0', trailingDistancePercentLong: WIDE_DISTANCE };
const TRAILING_TURNED_ON_FOR_THE_SYMBOL: Partial<NewSymbolTrailingStopOverride> = { useIndividualConfig: true, trailingStopEnabled: true };

const openTrade = async ({
  wallet = {},
  profile,
  symbolConfig,
  openedByHand = false,
  watchedInterval = ENTRY_INTERVAL,
  stopLoss = INITIAL_STOP,
  takeProfit = TAKE_PROFIT,
}: TradeOptions): Promise<string> => {
  const db = getTestDatabase();
  const { user } = await createAuthenticatedUser();
  const { id: walletId } = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  await createTestAutoTradingConfig({ userId: user.id, walletId });
  await db.update(autoTradingConfig).set({ ...WALLET_WITH_NO_OFFSET, trailingStopIndicatorInterval: TRAILING_INTERVAL, ...wallet }).where(eq(autoTradingConfig.walletId, walletId));

  if (profile) {
    const { id: profileId } = await createTestTradingProfile({ userId: user.id });
    await db.update(tradingProfiles).set(profile).where(eq(tradingProfiles.id, profileId));
    await createTestActiveWatcher({ userId: user.id, walletId, profileId, symbol: SYMBOL, interval: watchedInterval });
  }
  if (symbolConfig) await db.insert(symbolTrailingStopOverrides).values({ walletId, symbol: SYMBOL, ...symbolConfig });

  const { id } = await createTestTradeExecution({
    userId: user.id,
    walletId,
    symbol: SYMBOL,
    entryPrice: String(ENTRY_PRICE),
    stopLoss: String(stopLoss),
    takeProfit,
  });
  await db
    .update(tradeExecutions)
    .set({
      openedAt: new Date(Date.now() - TRADE_AGE_MS),
      entryInterval: ENTRY_INTERVAL,
      ...(openedByHand ? { setupType: null } : {}),
    })
    .where(eq(tradeExecutions.id, id));
  return id;
};

const seedMarket = async ({ price, averageTrueRange }: Market = DEFAULT_MARKET): Promise<void> => {
  const now = Date.now();
  await getTestDatabase().insert(klines).values(
    Array.from({ length: SEEDED_KLINES }, (_, index) => {
      const openTime = now - (SEEDED_KLINES - index) * TRAILING_INTERVAL_MS;
      return {
        symbol: SYMBOL,
        interval: TRAILING_INTERVAL,
        marketType: 'FUTURES' as const,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + TRAILING_INTERVAL_MS - 1),
        open: String(price),
        high: String(price + averageTrueRange / 2),
        low: String(price - averageTrueRange / 2),
        close: String(price),
        volume: '1000',
      };
    }),
  );
  await getTestDatabase().insert(priceCache).values({ symbol: `${SYMBOL}_FUTURES`, price: String(price), timestamp: new Date(now) });
};

const stopAfterOnePass = async (options: TradeOptions): Promise<number> => {
  const executionId = await openTrade(options);
  await trailingStopService.updateTrailingStops();
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!stored?.stopLoss) throw new Error(`Execution ${executionId} has no stored stop`);
  return parseFloat(stored.stopLoss);
};

describe('the trailing settings of a trade opened by a strategy', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    await seedMarket();
  });

  describe('come from the profile of its watcher', () => {
    it('for the distance', async () => {
      expect(await stopAfterOnePass({ profile: { trailingDistancePercentLong: NARROW_DISTANCE } })).toBeCloseTo(STOP_AT_NARROW_DISTANCE, PRICE_DECIMALS);
    });

    it('for a trailing switch turned off', async () => {
      expect(await stopAfterOnePass({ profile: { trailingStopEnabled: false } })).toBe(INITIAL_STOP);
    });

    it('for a trailing switch turned on over a wallet that has it off', async () => {
      const stop = await stopAfterOnePass({
        wallet: { trailingStopEnabled: false },
        profile: { trailingStopEnabled: true, trailingDistancePercentLong: NARROW_DISTANCE },
      });

      expect(stop).toBeCloseTo(STOP_AT_NARROW_DISTANCE, PRICE_DECIMALS);
    });

    it('unless the symbol has its own', async () => {
      const stop = await stopAfterOnePass({
        profile: { trailingDistancePercentLong: NARROW_DISTANCE },
        symbolConfig: { useIndividualConfig: true, trailingDistancePercentLong: NARROWER_DISTANCE },
      });

      expect(stop).toBeCloseTo(STOP_AT_NARROWER_DISTANCE, PRICE_DECIMALS);
    });

    it('unless the watcher follows another interval', async () => {
      const stop = await stopAfterOnePass({ profile: { trailingStopEnabled: false }, watchedInterval: OTHER_INTERVAL });

      expect(stop).toBeGreaterThan(INITIAL_STOP);
    });

    it('never for a trade opened by hand on the watched market', async () => {
      const settings: TradeOptions = { openedByHand: true, symbolConfig: TRAILING_TURNED_ON_FOR_THE_SYMBOL };
      const stop = await stopAfterOnePass({ ...settings, profile: { trailingDistancePercentLong: NARROW_DISTANCE } });

      expect(stop).toBeCloseTo(STOP_AT_ADAPTIVE_ATR, PRICE_DECIMALS);
    });
  });

  describe('scale the offset with volatility', () => {
    const wallet = { trailingStopOffsetPercent: DEFAULT_OFFSET, trailingDistancePercentLong: NARROW_DISTANCE };

    it('for a trade opened by a strategy', async () => {
      expect(await stopAfterOnePass({ wallet })).toBeCloseTo(STOP_AT_NARROW_DISTANCE * (1 - OFFSET_AT_MARKET_VOLATILITY), PRICE_DECIMALS);
    });

    it('not for a trade opened by hand', async () => {
      const stop = await stopAfterOnePass({ wallet, openedByHand: true, symbolConfig: TRAILING_TURNED_ON_FOR_THE_SYMBOL });

      expect(stop).toBeCloseTo(STOP_AT_NARROW_DISTANCE * (1 - Number(DEFAULT_OFFSET)), PRICE_DECIMALS);
    });
  });

  describe('on a target of 0.3%', () => {
    const wallet = { trailingStopOffsetPercent: DEFAULT_OFFSET, trailingDistancePercentLong: DEFAULT_DISTANCE };
    const trade = { wallet, takeProfit: SMALL_TARGET.takeProfit, stopLoss: SMALL_TARGET.stopLoss };

    beforeEach(async () => {
      await cleanupTables();
      await seedMarket(SMALL_TARGET);
    });

    it('keep the stop past the entry and its fees', async () => {
      expect(await stopAfterOnePass(trade)).toBeCloseTo(SMALL_TARGET_STOP_PAST_FEES, PRICE_DECIMALS);
    });

    it('leave the stop of a trade opened by hand where the fixed offset puts it', async () => {
      const stop = await stopAfterOnePass({ ...trade, openedByHand: true, symbolConfig: TRAILING_TURNED_ON_FOR_THE_SYMBOL });

      expect(stop).toBeCloseTo(SMALL_TARGET_STOP_AT_FIXED_OFFSET, PRICE_DECIMALS);
    });

    it('take no offset off a calm market in auto distance mode', async () => {
      const stop = await stopAfterOnePass({ ...trade, wallet: { ...wallet, trailingDistanceMode: 'auto' } });

      expect(stop).toBeCloseTo(SMALL_TARGET_TRAILING_FLOOR, PRICE_DECIMALS);
    });
  });

  describe('widen the ATR distance with volatility', () => {
    it('when adaptive trailing is on', async () => {
      expect(await stopAfterOnePass({ wallet: { useAdaptiveTrailing: true } })).toBeCloseTo(STOP_AT_ADAPTIVE_ATR, PRICE_DECIMALS);
    });

    it('not when the wallet turns adaptive trailing off', async () => {
      expect(await stopAfterOnePass({ wallet: { useAdaptiveTrailing: false } })).toBeCloseTo(STOP_AT_FIXED_ATR, PRICE_DECIMALS);
    });

    it('not when the profile turns adaptive trailing off', async () => {
      expect(await stopAfterOnePass({ profile: { useAdaptiveTrailing: false } })).toBeCloseTo(STOP_AT_FIXED_ATR, PRICE_DECIMALS);
    });

    it('always for a trade opened by hand', async () => {
      const stop = await stopAfterOnePass({
        openedByHand: true,
        wallet: { useAdaptiveTrailing: false },
        symbolConfig: TRAILING_TURNED_ON_FOR_THE_SYMBOL,
      });

      expect(stop).toBeCloseTo(STOP_AT_ADAPTIVE_ATR, PRICE_DECIMALS);
    });
  });
});
