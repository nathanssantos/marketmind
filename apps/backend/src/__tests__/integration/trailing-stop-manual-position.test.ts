import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { autoTradingConfig, klines, priceCache as storedPrices, setupDetections, tradeExecutions } from '../../db/schema';
import { priceCache as livePrices } from '../../services/market-data/price-cache';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop-service';
import { generateEntityId } from '../../utils/id';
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
const QUANTITY = '0.1';
const ENTRY_PRICE = 50_000;
const INITIAL_STOP = 49_000;
const TAKE_PROFIT = 60_000;
const PRICE_PAST_THE_ACTIVATION_LEVEL = 59_500;
const SETUP_TYPE = 'larry-williams-9-1';
const SETUP_CONFIDENCE = 80;
const KLINE_INTERVAL = '30m';
const KLINE_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const KLINE_HALF_RANGE = 0.1;
const POSITION_AGE_MS = 10 * TIME_MS.HOUR;

type Caller = ReturnType<typeof createAuthenticatedCaller>;

interface TradingAccount {
  caller: Caller;
  userId: string;
  walletId: string;
}

const openAccount = async (): Promise<TradingAccount> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  return { caller: createAuthenticatedCaller(user, session), userId: user.id, walletId: wallet.id };
};

const openAccountWithDefaultConfig = async (): Promise<TradingAccount> => {
  const account = await openAccount();
  await account.caller.autoTrading.getConfig({ walletId: account.walletId });
  return account;
};

const openExecutionOf = async (walletId: string) => {
  const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));
  const [execution] = rows.filter((row) => row.status === 'open');
  if (!execution) throw new Error(`No open execution on wallet ${walletId}`);
  return execution;
};

const openPositionFromTicket = async ({ caller, walletId }: TradingAccount) => {
  livePrices.updateFromWebSocket(SYMBOL, 'FUTURES', ENTRY_PRICE);
  await caller.trading.createOrder({
    walletId,
    symbol: SYMBOL,
    marketType: 'FUTURES',
    side: 'BUY',
    type: 'MARKET',
    quantity: QUANTITY,
    stopLoss: String(INITIAL_STOP),
    takeProfit: String(TAKE_PROFIT),
  });
  return openExecutionOf(walletId);
};

const openPositionFromAutoTrading = async ({ caller, userId, walletId }: TradingAccount) => {
  await caller.autoTrading.updateConfig({ walletId, isEnabled: true, enabledSetupTypes: [SETUP_TYPE] });
  const setupId = generateEntityId();
  await getTestDatabase().insert(setupDetections).values({
    id: setupId,
    userId,
    symbol: SYMBOL,
    interval: KLINE_INTERVAL,
    setupType: SETUP_TYPE,
    direction: 'LONG',
    entryPrice: String(ENTRY_PRICE),
    stopLoss: String(INITIAL_STOP),
    takeProfit: String(TAKE_PROFIT),
    confidence: SETUP_CONFIDENCE,
    expiresAt: new Date(Date.now() + TIME_MS.DAY),
  });
  await caller.autoTrading.executeSetup({ setupId, walletId });
  return openExecutionOf(walletId);
};

const letPriceRunPastTheActivationLevel = async (executionId: string): Promise<void> => {
  const now = Date.now();
  const db = getTestDatabase();
  await db.update(tradeExecutions).set({ openedAt: new Date(now - POSITION_AGE_MS) }).where(eq(tradeExecutions.id, executionId));
  await db.insert(klines).values(
    Array.from({ length: SEEDED_KLINES }, (_, index) => {
      const openTime = now - (SEEDED_KLINES - index) * KLINE_INTERVAL_MS;
      return {
        symbol: SYMBOL,
        interval: KLINE_INTERVAL,
        marketType: 'FUTURES' as const,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + KLINE_INTERVAL_MS - 1),
        open: String(PRICE_PAST_THE_ACTIVATION_LEVEL),
        high: String(PRICE_PAST_THE_ACTIVATION_LEVEL + KLINE_HALF_RANGE),
        low: String(PRICE_PAST_THE_ACTIVATION_LEVEL - KLINE_HALF_RANGE),
        close: String(PRICE_PAST_THE_ACTIVATION_LEVEL),
        volume: '1000',
      };
    }),
  );
  await db.insert(storedPrices).values({ symbol: `${SYMBOL}_FUTURES`, price: String(PRICE_PAST_THE_ACTIVATION_LEVEL), timestamp: new Date(now) });
};

const storedStopOf = async (executionId: string): Promise<number | null> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored.stopLoss === null ? null : parseFloat(stored.stopLoss);
};

const runTrailingPass = async (): Promise<string[]> =>
  (await trailingStopService.updateTrailingStops()).map((update) => update.executionId);

const setSymbolTrailing = ({ caller, walletId }: TradingAccount, fields: { useIndividualConfig?: boolean; trailingStopEnabled?: boolean }) =>
  caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, ...fields });

const turnSymbolTrailingOn = (account: TradingAccount) =>
  setSymbolTrailing(account, { useIndividualConfig: true, trailingStopEnabled: true });

const turnSymbolTrailingOff = (account: TradingAccount) =>
  setSymbolTrailing(account, { useIndividualConfig: true, trailingStopEnabled: false });

describe('which positions the trailing stop pass moves', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  describe('a position opened from the ticket', () => {
    it('is stored with no setup type, which is how the pass tells it was opened by hand', async () => {
      const account = await openAccountWithDefaultConfig();

      const execution = await openPositionFromTicket(account);

      expect(execution.setupType).toBeNull();
      expect(execution.stopLoss === null ? null : parseFloat(execution.stopLoss)).toBe(INITIAL_STOP);
    });

    it('keeps its stop on a wallet whose default config has trailing on', async () => {
      const account = await openAccountWithDefaultConfig();
      const [walletConfig] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, account.walletId));
      const execution = await openPositionFromTicket(account);
      await letPriceRunPastTheActivationLevel(execution.id);

      const moved = await runTrailingPass();

      expect(walletConfig?.trailingStopEnabled).toBe(true);
      expect(moved).toEqual([]);
      expect(await storedStopOf(execution.id)).toBe(INITIAL_STOP);
    });

    it('keeps its stop on a wallet that has no trading config at all', async () => {
      const account = await openAccount();
      const execution = await openPositionFromTicket(account);
      await letPriceRunPastTheActivationLevel(execution.id);

      const moved = await runTrailingPass();

      expect(moved).toEqual([]);
      expect(await storedStopOf(execution.id)).toBe(INITIAL_STOP);
    });

    it('gets its stop moved once the symbol turns its own trailing on', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromTicket(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await turnSymbolTrailingOn(account);

      const moved = await runTrailingPass();

      expect(moved).toEqual([execution.id]);
      expect(await storedStopOf(execution.id)).toBeGreaterThan(INITIAL_STOP);
    });

    it('keeps its stop when the symbol uses its own config but never turned the trailing switch on', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromTicket(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await setSymbolTrailing(account, { useIndividualConfig: true });

      const moved = await runTrailingPass();

      expect(moved).toEqual([]);
      expect(await storedStopOf(execution.id)).toBe(INITIAL_STOP);
    });

    it('keeps its stop when the symbol stored trailing on but no longer uses its own config', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromTicket(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await turnSymbolTrailingOn(account);
      await setSymbolTrailing(account, { useIndividualConfig: false });

      const moved = await runTrailingPass();

      expect(moved).toEqual([]);
      expect(await storedStopOf(execution.id)).toBe(INITIAL_STOP);
    });

    it('keeps its stop when the symbol turns its own trailing off', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromTicket(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await turnSymbolTrailingOff(account);

      const moved = await runTrailingPass();

      expect(moved).toEqual([]);
      expect(await storedStopOf(execution.id)).toBe(INITIAL_STOP);
    });
  });

  describe('a position opened from the ticket whose trailing is turned off from the chart', () => {
    it('gets its stop moved again once the ticket turns the symbol trailing switch back on', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromTicket(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await turnSymbolTrailingOff(account);
      const movedWhileOff = await runTrailingPass();
      await setSymbolTrailing(account, { trailingStopEnabled: true });

      const movedOnceBackOn = await runTrailingPass();

      expect(movedWhileOff).toEqual([]);
      expect(movedOnceBackOn).toEqual([execution.id]);
      expect(await storedStopOf(execution.id)).toBeGreaterThan(INITIAL_STOP);
    });
  });

  describe('a position opened by auto-trading', () => {
    it('is stored with the setup type that opened it', async () => {
      const account = await openAccountWithDefaultConfig();

      const execution = await openPositionFromAutoTrading(account);

      expect(execution.setupType).toBe(SETUP_TYPE);
    });

    it('gets its stop moved on a wallet whose default config has trailing on', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromAutoTrading(account);
      await letPriceRunPastTheActivationLevel(execution.id);

      const moved = await runTrailingPass();

      expect(moved).toEqual([execution.id]);
      expect(await storedStopOf(execution.id)).toBeGreaterThan(INITIAL_STOP);
    });

    it('gets its stop moved when the symbol turns its own trailing on', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromAutoTrading(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await turnSymbolTrailingOn(account);

      const moved = await runTrailingPass();

      expect(moved).toEqual([execution.id]);
      expect(await storedStopOf(execution.id)).toBeGreaterThan(INITIAL_STOP);
    });

    it('follows the wallet config when the symbol uses its own config but never touched the trailing switch', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromAutoTrading(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await setSymbolTrailing(account, { useIndividualConfig: true });

      const moved = await runTrailingPass();

      expect(moved).toEqual([execution.id]);
      expect(await storedStopOf(execution.id)).toBeGreaterThan(INITIAL_STOP);
    });

    it('keeps its stop when the wallet config turns trailing off', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromAutoTrading(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await account.caller.autoTrading.updateConfig({ walletId: account.walletId, trailingStopEnabled: false });

      const moved = await runTrailingPass();

      expect(moved).toEqual([]);
      expect(await storedStopOf(execution.id)).toBe(INITIAL_STOP);
    });

    it('keeps its stop when the symbol turns its own trailing off', async () => {
      const account = await openAccountWithDefaultConfig();
      const execution = await openPositionFromAutoTrading(account);
      await letPriceRunPastTheActivationLevel(execution.id);
      await turnSymbolTrailingOff(account);

      const moved = await runTrailingPass();

      expect(moved).toEqual([]);
      expect(await storedStopOf(execution.id)).toBe(INITIAL_STOP);
    });
  });
});
