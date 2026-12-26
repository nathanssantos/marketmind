import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets } from '../../db/schema';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser } from '../helpers/test-fixtures';

const fakeBinance = vi.hoisted(() => {
  interface ClientOptions {
    testnet?: boolean;
  }

  interface BinanceRejection {
    code: number;
    message: string;
  }

  const SERVER_TIME = 1_766_700_000_000;
  const ENDPOINT_MISSING_ON_TESTNET: BinanceRejection = { code: -5000, message: 'Path /sapi/v1/account/apiRestrictions, Method GET is invalid' };

  const state = {
    keyRejection: null as BinanceRejection | null,
    keyPermissions: { enableReading: true, enableFutures: true } as Record<string, unknown>,
    futuresAccountSettings: { canTrade: true, dualSidePosition: false, multiAssetsMargin: false } as Record<string, unknown>,
    futuresUsdtMarginBalance: '1500.5',
    spotUsdtFree: '320.25',
    signedRequests: [] as string[],
  };

  const reset = (): void => {
    state.keyRejection = null;
    state.keyPermissions = { enableReading: true, enableFutures: true };
    state.futuresAccountSettings = { canTrade: true, dualSidePosition: false, multiAssetsMargin: false };
    state.futuresUsdtMarginBalance = '1500.5';
    state.spotUsdtFree = '320.25';
    state.signedRequests = [];
  };

  const answerSignedRequest = <T>(endpoint: string, body: T): T => {
    state.signedRequests.push(endpoint);
    if (state.keyRejection) throw state.keyRejection;
    return body;
  };

  class FakeUsdmClient {
    constructor(private readonly options: ClientOptions = {}) {}

    setTimeOffset(): void {}

    getTimeOffset(): number {
      return 0;
    }

    async getServerTime(): Promise<number> {
      return SERVER_TIME;
    }

    async getFuturesAccountConfig(): Promise<Record<string, unknown>> {
      return answerSignedRequest(`${this.host()}/fapi/v1/accountConfig`, state.futuresAccountSettings);
    }

    async getAccountInformationV3(): Promise<{ assets: Array<{ asset: string; marginBalance: string }> }> {
      return answerSignedRequest(`${this.host()}/fapi/v3/account`, {
        assets: [{ asset: 'USDT', marginBalance: state.futuresUsdtMarginBalance }],
      });
    }

    private host(): string {
      return this.options.testnet ? 'futures-testnet' : 'futures-live';
    }
  }

  class FakeMainClient {
    constructor(private readonly options: ClientOptions = {}) {}

    setTimeOffset(): void {}

    getTimeOffset(): number {
      return 0;
    }

    async testConnectivity(): Promise<Record<string, never>> {
      return {};
    }

    async getServerTime(): Promise<number> {
      return SERVER_TIME;
    }

    async getApiKeyPermissions(): Promise<Record<string, unknown>> {
      if (this.options.testnet) throw ENDPOINT_MISSING_ON_TESTNET;
      return answerSignedRequest('spot-live/sapi/v1/account/apiRestrictions', state.keyPermissions);
    }

    async getAccountInformation(): Promise<{ balances: Array<{ asset: string; free: string }> }> {
      return answerSignedRequest(`${this.options.testnet ? 'spot-testnet' : 'spot-live'}/api/v3/account`, {
        balances: [{ asset: 'USDT', free: state.spotUsdtFree }],
      });
    }
  }

  return { state, reset, SERVER_TIME, FakeUsdmClient, FakeMainClient };
});

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  return { ...actual, USDMClient: fakeBinance.FakeUsdmClient, MainClient: fakeBinance.FakeMainClient };
});

const KEY_REJECTED_BY_BINANCE = { code: -2015, message: 'Invalid API-key, IP, or permissions for action.' };

const setup = async () => {
  const { user, session } = await createAuthenticatedUser();
  return { user, caller: createAuthenticatedCaller(user, session) };
};

const storedWalletsOf = async (userId: string) =>
  getTestDatabase().select().from(wallets).where(eq(wallets.userId, userId));

const futuresWallet = (walletType: 'live' | 'testnet') => ({
  name: 'Futures',
  apiKey: 'key',
  apiSecret: 'secret',
  walletType,
  marketType: 'FUTURES' as const,
  exchange: 'BINANCE' as const,
});

describe('Binance futures wallets require a tradable, one-way, single-asset account', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeBinance.reset();
  });

  describe('wallet.create', () => {
    it('refuses a live key that has no futures trading permission and stores no wallet', async () => {
      fakeBinance.state.keyPermissions = { enableReading: true, enableFutures: false };
      const { user, caller } = await setup();

      await expect(caller.wallet.create(futuresWallet('live'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('Enable Futures'),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it.each(['live', 'testnet'] as const)('refuses a %s account in Hedge Mode and stores no wallet', async (walletType) => {
      fakeBinance.state.futuresAccountSettings = { canTrade: true, dualSidePosition: true, multiAssetsMargin: false };
      const { user, caller } = await setup();

      const refusal = await caller.wallet.create(futuresWallet(walletType)).catch((error: unknown) => error);

      expect(refusal).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('Hedge Mode') });
      expect(refusal).toMatchObject({ message: expect.stringContaining('One-way Mode') });
      expect(refusal).not.toMatchObject({ message: expect.stringContaining('Multi-Assets Mode') });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it.each(['live', 'testnet'] as const)('refuses a %s account in Multi-Assets Mode and stores no wallet', async (walletType) => {
      fakeBinance.state.futuresAccountSettings = { canTrade: true, dualSidePosition: false, multiAssetsMargin: true };
      const { user, caller } = await setup();

      const refusal = await caller.wallet.create(futuresWallet(walletType)).catch((error: unknown) => error);

      expect(refusal).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('Multi-Assets Mode') });
      expect(refusal).toMatchObject({ message: expect.stringContaining('Single-Asset Mode') });
      expect(refusal).not.toMatchObject({ message: expect.stringContaining('Hedge Mode') });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it.each(['live', 'testnet'] as const)('refuses a %s account that Binance reports as unable to trade', async (walletType) => {
      fakeBinance.state.futuresAccountSettings = { canTrade: false, dualSidePosition: false, multiAssetsMargin: false };
      const { user, caller } = await setup();

      await expect(caller.wallet.create(futuresWallet(walletType))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('cannot trade'),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it('names every account setting to change in a single refusal', async () => {
      fakeBinance.state.futuresAccountSettings = { canTrade: true, dualSidePosition: true, multiAssetsMargin: true };
      const { caller } = await setup();

      const refusal = await caller.wallet.create(futuresWallet('live')).catch((error: unknown) => error);

      expect(refusal).toMatchObject({ message: expect.stringContaining('Hedge Mode') });
      expect(refusal).toMatchObject({ message: expect.stringContaining('Multi-Assets Mode') });
    });

    it('refuses an account whose position mode Binance did not report', async () => {
      fakeBinance.state.futuresAccountSettings = { canTrade: true, multiAssetsMargin: false };
      const { user, caller } = await setup();

      await expect(caller.wallet.create(futuresWallet('live'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('futures account settings'),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it('refuses a live key whose futures permission Binance did not report', async () => {
      fakeBinance.state.keyPermissions = { enableReading: true };
      const { user, caller } = await setup();

      await expect(caller.wallet.create(futuresWallet('live'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('API key permissions'),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it.each(['live', 'testnet'] as const)('repeats the reason Binance gave when it rejects a %s key', async (walletType) => {
      fakeBinance.state.keyRejection = KEY_REJECTED_BY_BINANCE;
      const { user, caller } = await setup();

      await expect(caller.wallet.create(futuresWallet(walletType))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining(KEY_REJECTED_BY_BINANCE.message),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it('creates a live wallet after reading the key permissions and the account settings on the live hosts', async () => {
      const { user, caller } = await setup();

      const created = await caller.wallet.create(futuresWallet('live'));

      expect(created).toMatchObject({ walletType: 'live', marketType: 'FUTURES', initialBalance: '1500.5', currentBalance: '1500.5' });
      expect(fakeBinance.state.signedRequests).toEqual(
        expect.arrayContaining(['spot-live/sapi/v1/account/apiRestrictions', 'futures-live/fapi/v1/accountConfig']),
      );
      const stored = await storedWalletsOf(user.id);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ walletType: 'live', marketType: 'FUTURES', exchange: 'BINANCE' });
      expect(Number(stored[0]?.initialBalance)).toBe(1500.5);
    });

    it('creates a testnet wallet without the key permissions endpoint, which testnet does not have', async () => {
      const { user, caller } = await setup();

      const created = await caller.wallet.create(futuresWallet('testnet'));

      expect(created).toMatchObject({ walletType: 'testnet', marketType: 'FUTURES', initialBalance: '1500.5' });
      expect(fakeBinance.state.signedRequests).toContain('futures-testnet/fapi/v1/accountConfig');
      expect(await storedWalletsOf(user.id)).toHaveLength(1);
    });

    it.each(['live', 'testnet'] as const)('creates a %s spot wallet with the account read alone, whatever the futures account looks like', async (walletType) => {
      fakeBinance.state.keyPermissions = { enableReading: true, enableFutures: false };
      fakeBinance.state.futuresAccountSettings = { canTrade: false, dualSidePosition: true, multiAssetsMargin: true };
      const { user, caller } = await setup();

      const created = await caller.wallet.create({ ...futuresWallet(walletType), name: 'Spot', marketType: 'SPOT' });

      expect(created).toMatchObject({ walletType, marketType: 'SPOT', initialBalance: '320.25' });
      expect(fakeBinance.state.signedRequests).toEqual([`spot-${walletType}/api/v3/account`]);
      expect(await storedWalletsOf(user.id)).toHaveLength(1);
    });
  });

  describe('wallet.testConnection', () => {
    const createdFuturesWallet = async (walletType: 'live' | 'testnet') => {
      const { caller } = await setup();
      const wallet = await caller.wallet.create(futuresWallet(walletType));
      fakeBinance.state.signedRequests = [];
      return { caller, wallet };
    };

    it.each(['live', 'testnet'] as const)('reports a %s futures wallet as not connected when Binance rejects its key, even though the public clock answers', async (walletType) => {
      const { caller, wallet } = await createdFuturesWallet(walletType);
      fakeBinance.state.keyRejection = KEY_REJECTED_BY_BINANCE;

      const result = await caller.wallet.testConnection({ id: wallet.id });

      expect(result).toMatchObject({ connected: false, walletType, marketType: 'FUTURES', error: KEY_REJECTED_BY_BINANCE.message });
    });

    it('reports a live futures wallet as not connected once its key loses the futures trading permission', async () => {
      const { caller, wallet } = await createdFuturesWallet('live');
      fakeBinance.state.keyPermissions = { enableReading: true, enableFutures: false };

      const result = await caller.wallet.testConnection({ id: wallet.id });

      expect(result).toMatchObject({ connected: false, error: expect.stringContaining('Enable Futures') });
    });

    it('reports a futures wallet as not connected once its account is switched to Hedge Mode', async () => {
      const { caller, wallet } = await createdFuturesWallet('testnet');
      fakeBinance.state.futuresAccountSettings = { canTrade: true, dualSidePosition: true, multiAssetsMargin: false };

      const result = await caller.wallet.testConnection({ id: wallet.id });

      expect(result).toMatchObject({ connected: false, error: expect.stringContaining('Hedge Mode') });
    });

    it.each(['live', 'testnet'] as const)('reports a healthy %s futures wallet as connected with the server time', async (walletType) => {
      const { caller, wallet } = await createdFuturesWallet(walletType);

      const result = await caller.wallet.testConnection({ id: wallet.id });

      expect(result).toEqual({ connected: true, walletType, marketType: 'FUTURES', serverTime: fakeBinance.SERVER_TIME });
      expect(fakeBinance.state.signedRequests).toContain(`futures-${walletType}/fapi/v1/accountConfig`);
    });

    it('keeps the spot connection test unsigned', async () => {
      const { caller } = await setup();
      const wallet = await caller.wallet.create({ ...futuresWallet('live'), name: 'Spot', marketType: 'SPOT' });
      fakeBinance.state.signedRequests = [];
      fakeBinance.state.keyRejection = KEY_REJECTED_BY_BINANCE;

      const result = await caller.wallet.testConnection({ id: wallet.id });

      expect(result).toEqual({ connected: true, walletType: 'live', marketType: 'SPOT', serverTime: fakeBinance.SERVER_TIME });
      expect(fakeBinance.state.signedRequests).toEqual([]);
    });
  });
});
