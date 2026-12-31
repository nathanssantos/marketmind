import { UI_INTERVALS } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { autoTradingConfig, symbolTrailingStopOverrides, tradeExecutions } from '../../db/schema';
import { priceCache as livePrices } from '../../services/market-data/price-cache';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop';
import { appRouter } from '../../trpc/router';
import { applyConfigFieldsToUpdate } from '../../utils/config-field-registry';
import { applyFilterInputToUpdate } from '../../services/filters/filter-registry';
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
const INTERVAL_OF_TRADES_OPENED_BY_HAND = '30m';
const ROBOT_INTERVAL = '15m';
const WALLET_INTERVAL = '1h';
const SYMBOL_INTERVAL = '4h';
const INTERVAL_THAT_DOES_NOT_EXIST = 'banana';
const LEVERAGE_SENT_WITH_THE_REFUSED_INTERVAL = 7;
const WALLET_KEY = 'walletId';
const ANY_WALLET_ID = 'wallet-1';
const VALIDATION_REFUSAL = { code: 'BAD_REQUEST' };

type Caller = ReturnType<typeof createAuthenticatedCaller>;

interface TradingAccount {
  caller: Caller;
  walletId: string;
}

const openAccount = async (): Promise<TradingAccount> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const caller = createAuthenticatedCaller(user, session);
  await caller.autoTrading.getConfig({ walletId: wallet.id });
  return { caller, walletId: wallet.id };
};

const openTrailingPosition = async ({ caller, walletId }: TradingAccount): Promise<void> => {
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
  await caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: true });
};

const storedWalletConfig = async (walletId: string) => {
  const [stored] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, walletId)).limit(1);
  if (!stored) throw new Error(`Wallet ${walletId} has no config`);
  return stored;
};

const storedSymbolConfig = async (walletId: string) => {
  const [stored] = await getTestDatabase().select().from(symbolTrailingStopOverrides).where(eq(symbolTrailingStopOverrides.walletId, walletId)).limit(1);
  return stored;
};

const objectInputOf = (route: { _def: { inputs: unknown[] } }): z.ZodObject => {
  const [input] = route._def.inputs;
  if (!(input instanceof z.ZodObject)) throw new Error('The route no longer takes one object as its input');
  return input;
};

const walletConfigInput = (): z.ZodObject => objectInputOf(appRouter.autoTrading.updateConfig);
const symbolConfigInput = (): z.ZodObject => objectInputOf(appRouter.trading.updateSymbolTrailingConfig);

describe('trailing indicator interval', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  describe('chosen for the wallet', () => {
    it('is stored and read back', async () => {
      const { caller, walletId } = await openAccount();

      await caller.autoTrading.updateConfig({ walletId, trailingStopIndicatorInterval: WALLET_INTERVAL });

      expect((await caller.autoTrading.getConfig({ walletId })).trailingStopIndicatorInterval).toBe(WALLET_INTERVAL);
      expect((await storedWalletConfig(walletId)).trailingStopIndicatorInterval).toBe(WALLET_INTERVAL);
    });

    it('is refused when the interval does not exist, and nothing is written', async () => {
      const { caller, walletId } = await openAccount();
      const before = await storedWalletConfig(walletId);

      const refusedUpdate = caller.autoTrading.updateConfig({
        walletId,
        leverage: LEVERAGE_SENT_WITH_THE_REFUSED_INTERVAL,
        trailingStopIndicatorInterval: INTERVAL_THAT_DOES_NOT_EXIST as never,
      });

      await expect(refusedUpdate).rejects.toMatchObject(VALIDATION_REFUSAL);
      expect(before.trailingStopIndicatorInterval).toBeNull();
      expect(await storedWalletConfig(walletId)).toEqual(before);
    });

    it('is the interval of the candles an open trailing position reads', async () => {
      const account = await openAccount();
      await openTrailingPosition(account);

      await account.caller.autoTrading.updateConfig({ walletId: account.walletId, trailingStopIndicatorInterval: WALLET_INTERVAL });

      expect(await trailingStopService.klineStreamsRead()).toEqual([
        { exchange: 'BINANCE', marketType: 'FUTURES', symbol: SYMBOL, interval: WALLET_INTERVAL },
      ]);
    });
  });

  describe('not chosen', () => {
    const streamsOfOpenPosition = async (interval: string) => {
      expect(await trailingStopService.klineStreamsRead()).toEqual([
        { exchange: 'BINANCE', marketType: 'FUTURES', symbol: SYMBOL, interval },
      ]);
    };

    it('follows the interval of a trade opened by the robot', async () => {
      const account = await openAccount();
      await openTrailingPosition(account);
      await getTestDatabase().update(tradeExecutions).set({ entryInterval: ROBOT_INTERVAL }).where(eq(tradeExecutions.walletId, account.walletId));

      await streamsOfOpenPosition(ROBOT_INTERVAL);
    });

    it('reads 30 minutes for a trade opened by hand', async () => {
      const account = await openAccount();
      await openTrailingPosition(account);

      await streamsOfOpenPosition(INTERVAL_OF_TRADES_OPENED_BY_HAND);
    });

    it('is restored with null after an interval was chosen', async () => {
      const { caller, walletId } = await openAccount();
      await caller.autoTrading.updateConfig({ walletId, trailingStopIndicatorInterval: WALLET_INTERVAL });

      await caller.autoTrading.updateConfig({ walletId, trailingStopIndicatorInterval: null });

      expect((await storedWalletConfig(walletId)).trailingStopIndicatorInterval).toBeNull();
    });
  });

  describe('chosen for one symbol', () => {
    it('is stored', async () => {
      const { caller, walletId } = await openAccount();

      await caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, useIndividualConfig: true, indicatorInterval: SYMBOL_INTERVAL });

      expect((await storedSymbolConfig(walletId))?.indicatorInterval).toBe(SYMBOL_INTERVAL);
    });

    it('is refused when the interval does not exist, and no row is created', async () => {
      const { caller, walletId } = await openAccount();

      const refusedUpdate = caller.trading.updateSymbolTrailingConfig({
        walletId,
        symbol: SYMBOL,
        useIndividualConfig: true,
        indicatorInterval: INTERVAL_THAT_DOES_NOT_EXIST as never,
      });

      await expect(refusedUpdate).rejects.toMatchObject(VALIDATION_REFUSAL);
      expect(await storedSymbolConfig(walletId)).toBeUndefined();
    });

    it('is refused when the interval does not exist, and the stored row stays as it was', async () => {
      const { caller, walletId } = await openAccount();
      await caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, useIndividualConfig: true, indicatorInterval: SYMBOL_INTERVAL });
      const before = await storedSymbolConfig(walletId);

      const refusedUpdate = caller.trading.updateSymbolTrailingConfig({
        walletId,
        symbol: SYMBOL,
        useIndividualConfig: false,
        indicatorInterval: INTERVAL_THAT_DOES_NOT_EXIST as never,
      });

      await expect(refusedUpdate).rejects.toMatchObject(VALIDATION_REFUSAL);
      expect(before?.indicatorInterval).toBe(SYMBOL_INTERVAL);
      expect(await storedSymbolConfig(walletId)).toEqual(before);
    });

    it('is cleared with null, which hands the symbol back to the wallet interval', async () => {
      const account = await openAccount();
      const { caller, walletId } = account;
      await openTrailingPosition(account);
      await caller.autoTrading.updateConfig({ walletId, trailingStopIndicatorInterval: WALLET_INTERVAL });
      await caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, indicatorInterval: SYMBOL_INTERVAL });

      await caller.trading.updateSymbolTrailingConfig({ walletId, symbol: SYMBOL, indicatorInterval: null });

      expect((await storedSymbolConfig(walletId))?.indicatorInterval).toBeNull();
      expect(await trailingStopService.klineStreamsRead()).toEqual([
        { exchange: 'BINANCE', marketType: 'FUTURES', symbol: SYMBOL, interval: WALLET_INTERVAL },
      ]);
    });
  });

  describe('offered by the timeframe selector', () => {
    it('is accepted by the wallet route, whichever interval is picked', () => {
      const refused = UI_INTERVALS.filter(
        (interval) => !walletConfigInput().safeParse({ walletId: ANY_WALLET_ID, trailingStopIndicatorInterval: interval }).success,
      );

      expect(refused).toEqual([]);
    });

    it('is accepted by the symbol route, whichever interval is picked', () => {
      const refused = UI_INTERVALS.filter(
        (interval) => !symbolConfigInput().safeParse({ walletId: ANY_WALLET_ID, symbol: SYMBOL, indicatorInterval: interval }).success,
      );

      expect(refused).toEqual([]);
    });
  });
});

describe('fields the wallet config route accepts', () => {
  it('are all written by a registry', () => {
    const acceptedFields = Object.keys(walletConfigInput().shape).filter((field) => field !== WALLET_KEY);
    const everyFieldSent = Object.fromEntries(acceptedFields.map((field) => [field, []]));
    const written: Record<string, unknown> = {};

    applyConfigFieldsToUpdate(everyFieldSent, written);
    applyFilterInputToUpdate(everyFieldSent, written);

    expect(acceptedFields.filter((field) => !(field in written))).toEqual([]);
  });
});
