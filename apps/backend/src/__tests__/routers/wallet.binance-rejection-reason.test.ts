import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets } from '../../db/schema';
import { fakeBinance } from '../helpers/fake-binance-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

const KEY_REJECTED_BY_BINANCE = { code: -2015, message: 'Invalid API-key, IP, or permissions for action.' };
const REQUESTS_REFUSED_BY_BINANCE = { code: -1003, message: 'Too many requests; current limit is 2400 request weight per minute.' };
const BINANCE_UNREACHABLE = new Error('getaddrinfo ENOTFOUND api.binance.com');

const WALLET_TYPES = ['live', 'testnet'] as const;
const MARKET_TYPES = ['SPOT', 'FUTURES'] as const;

const setup = async () => {
  const { user, session } = await createAuthenticatedUser();
  return { user, caller: createAuthenticatedCaller(user, session) };
};

const storedWalletsOf = async (userId: string) =>
  getTestDatabase().select().from(wallets).where(eq(wallets.userId, userId));

const binanceWallet = (walletType: 'live' | 'testnet', marketType: 'SPOT' | 'FUTURES') => ({
  name: 'Binance',
  apiKey: 'key',
  apiSecret: 'secret',
  walletType,
  marketType,
  exchange: 'BINANCE' as const,
});

describe('a Binance rejection reaches the user with the reason Binance gave', () => {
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
    it.each(WALLET_TYPES)('repeats the reason Binance gave when it rejects the key of a %s spot wallet', async (walletType) => {
      fakeBinance.state.keyRejection = KEY_REJECTED_BY_BINANCE;
      const { user, caller } = await setup();

      await expect(caller.wallet.create(binanceWallet(walletType, 'SPOT'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: `Failed to connect to Binance SPOT ${walletType}: ${KEY_REJECTED_BY_BINANCE.message}`,
      });
      expect(fakeBinance.state.signedRequests).toEqual([`spot-${walletType}/api/v3/account`]);
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it('keeps the message of a failure that is already an error', async () => {
      fakeBinance.state.keyRejection = BINANCE_UNREACHABLE;
      const { caller } = await setup();

      await expect(caller.wallet.create(binanceWallet('live', 'SPOT'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: `Failed to connect to Binance SPOT live: ${BINANCE_UNREACHABLE.message}`,
      });
    });
  });

  const createdWallet = async (walletType: 'live' | 'testnet', marketType: 'SPOT' | 'FUTURES') => {
    const { caller } = await setup();
    const wallet = await caller.wallet.create(binanceWallet(walletType, marketType));
    return { caller, wallet };
  };

  describe('wallet.testConnection', () => {
    describe.each(MARKET_TYPES)('%s wallet', (marketType) => {
      it.each(WALLET_TYPES)('repeats the reason Binance gave when it refuses the public requests of a %s wallet', async (walletType) => {
        const { caller, wallet } = await createdWallet(walletType, marketType);
        fakeBinance.state.publicRejection = REQUESTS_REFUSED_BY_BINANCE;

        const result = await caller.wallet.testConnection({ id: wallet.id });

        expect(result).toEqual({ connected: false, walletType, marketType, error: REQUESTS_REFUSED_BY_BINANCE.message });
      });

      it('keeps the message of a failure that is already an error', async () => {
        const { caller, wallet } = await createdWallet('live', marketType);
        fakeBinance.state.publicRejection = BINANCE_UNREACHABLE;

        const result = await caller.wallet.testConnection({ id: wallet.id });

        expect(result).toEqual({ connected: false, walletType: 'live', marketType, error: BINANCE_UNREACHABLE.message });
      });
    });
  });

  describe.each(MARKET_TYPES)('wallet.getPortfolio of a %s wallet', (marketType) => {
    it('repeats the reason Binance gave when it rejects the key', async () => {
      const { caller, wallet } = await createdWallet('live', marketType);
      fakeBinance.state.keyRejection = KEY_REJECTED_BY_BINANCE;

      await expect(caller.wallet.getPortfolio({ id: wallet.id })).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Failed to fetch portfolio from Binance live ${marketType}: ${KEY_REJECTED_BY_BINANCE.message}`,
      });
    });

    it('keeps the message of a failure that is already an error', async () => {
      const { caller, wallet } = await createdWallet('live', marketType);
      fakeBinance.state.keyRejection = BINANCE_UNREACHABLE;

      await expect(caller.wallet.getPortfolio({ id: wallet.id })).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Failed to fetch portfolio from Binance live ${marketType}: ${BINANCE_UNREACHABLE.message}`,
      });
    });
  });

  describe.each(MARKET_TYPES)('wallet.syncBalance of a %s wallet', (marketType) => {
    it('repeats the reason Binance gave when it rejects the key', async () => {
      const { caller, wallet } = await createdWallet('live', marketType);
      fakeBinance.state.keyRejection = KEY_REJECTED_BY_BINANCE;

      await expect(caller.wallet.syncBalance({ id: wallet.id })).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Failed to sync balance from Binance live: ${KEY_REJECTED_BY_BINANCE.message}`,
      });
    });

    it('keeps the message of a failure that is already an error', async () => {
      const { caller, wallet } = await createdWallet('live', marketType);
      fakeBinance.state.keyRejection = BINANCE_UNREACHABLE;

      await expect(caller.wallet.syncBalance({ id: wallet.id })).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Failed to sync balance from Binance live: ${BINANCE_UNREACHABLE.message}`,
      });
    });
  });

  describe.each([
    ['syncTransfers', 'Failed to sync transfers'],
    ['fullResyncIncome', 'Failed to backfill income'],
    ['runFullAudit', 'Full audit failed'],
  ] as const)('wallet.%s', (route, failure) => {
    it('repeats the reason Binance gave when it rejects the key', async () => {
      const { caller, wallet } = await createdWallet('live', 'FUTURES');
      fakeBinance.state.keyRejection = KEY_REJECTED_BY_BINANCE;

      await expect(caller.wallet[route]({ id: wallet.id })).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        message: `${failure}: ${KEY_REJECTED_BY_BINANCE.message}`,
      });
    });

    it('keeps the message of a failure that is already an error', async () => {
      const { caller, wallet } = await createdWallet('live', 'FUTURES');
      fakeBinance.state.keyRejection = BINANCE_UNREACHABLE;

      await expect(caller.wallet[route]({ id: wallet.id })).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        message: `${failure}: ${BINANCE_UNREACHABLE.message}`,
      });
    });
  });
});
