import { generateKeyPairSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets } from '../../db/schema';
import { decryptApiKey } from '../../services/account/encryption';
import { fakeBinance } from '../helpers/fake-binance-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

const setup = async () => {
  const { user, session } = await createAuthenticatedUser();
  return { user, caller: createAuthenticatedCaller(user, session) };
};

const storedWalletsOf = async (userId: string) =>
  getTestDatabase().select().from(wallets).where(eq(wallets.userId, userId));

const binanceWallet = (marketType: 'SPOT' | 'FUTURES', walletType: 'live' | 'testnet' = 'live') => ({
  name: `Binance ${marketType}`,
  apiKey: 'key',
  apiSecret: 'secret',
  walletType,
  marketType,
  exchange: 'BINANCE' as const,
});

describe('Binance spot wallets and wallets that share a key', () => {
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

  describe('spot trading permission', () => {
    it('refuses a live key that cannot trade spot and stores no wallet', async () => {
      fakeBinance.state.keyPermissions = { enableReading: true, enableFutures: true, enableSpotAndMarginTrading: false };
      const { user, caller } = await setup();

      await expect(caller.wallet.create(binanceWallet('SPOT'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('Enable Spot & Margin Trading'),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it('refuses a live key whose spot permission Binance did not report', async () => {
      fakeBinance.state.keyPermissions = { enableReading: true, enableFutures: true };
      const { user, caller } = await setup();

      await expect(caller.wallet.create(binanceWallet('SPOT'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('API key permissions'),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(0);
    });

    it('does not ask testnet for the key permissions, which testnet does not have', async () => {
      const { caller } = await setup();

      await expect(caller.wallet.create(binanceWallet('SPOT', 'testnet'))).resolves.toMatchObject({ marketType: 'SPOT' });
    });
  });

  it('stores a private key pasted without its line breaks as a key that can sign', async () => {
    const privateKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const { user, caller } = await setup();

    await caller.wallet.create({ ...binanceWallet('SPOT'), apiSecret: privateKey.replace(/\n/g, '') });

    const [stored] = await storedWalletsOf(user.id);
    expect(decryptApiKey(stored!.apiSecretEncrypted)).toBe(privateKey);
  });

  describe('wallet.createWithKeyOf', () => {
    it.each(['live', 'testnet'] as const)('opens a %s spot wallet with the key of the futures wallet', async (walletType) => {
      const { user, caller } = await setup();
      const futures = await caller.wallet.create(binanceWallet('FUTURES', walletType));

      const spot = await caller.wallet.createWithKeyOf({ sourceWalletId: futures.id, name: 'Spot', marketType: 'SPOT' });

      expect(spot).toMatchObject({ name: 'Spot', walletType, marketType: 'SPOT', initialBalance: '320.25' });
      const stored = await storedWalletsOf(user.id);
      expect(stored).toHaveLength(2);
      for (const wallet of stored) {
        expect(decryptApiKey(wallet.apiKeyEncrypted)).toBe('key');
        expect(decryptApiKey(wallet.apiSecretEncrypted)).toBe('secret');
      }
    });

    it('opens a futures wallet with the key of the spot wallet', async () => {
      const { caller } = await setup();
      const spot = await caller.wallet.create(binanceWallet('SPOT'));

      await expect(caller.wallet.createWithKeyOf({ sourceWalletId: spot.id, name: 'Futures', marketType: 'FUTURES' }))
        .resolves.toMatchObject({ marketType: 'FUTURES', initialBalance: '1500.5' });
    });

    it('refuses when the key cannot trade the other market', async () => {
      fakeBinance.state.keyPermissions = { enableReading: true, enableFutures: true, enableSpotAndMarginTrading: false };
      const { user, caller } = await setup();
      const futures = await caller.wallet.create(binanceWallet('FUTURES'));

      await expect(caller.wallet.createWithKeyOf({ sourceWalletId: futures.id, name: 'Spot', marketType: 'SPOT' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('Enable Spot & Margin Trading'),
      });
      expect(await storedWalletsOf(user.id)).toHaveLength(1);
    });

    it('refuses a second wallet of the same key and market', async () => {
      const { user, caller } = await setup();
      const futures = await caller.wallet.create(binanceWallet('FUTURES'));
      await caller.wallet.createWithKeyOf({ sourceWalletId: futures.id, name: 'Spot', marketType: 'SPOT' });

      await expect(caller.wallet.createWithKeyOf({ sourceWalletId: futures.id, name: 'Spot again', marketType: 'SPOT' })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('"Spot"'),
      });
      await expect(caller.wallet.createWithKeyOf({ sourceWalletId: futures.id, name: 'Futures again', marketType: 'FUTURES' })).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await storedWalletsOf(user.id)).toHaveLength(2);
    });

    it('refuses the key of a paper wallet, which has none', async () => {
      const { caller } = await setup();
      const paper = await caller.wallet.createPaper({ name: 'Paper', marketType: 'FUTURES' });

      await expect(caller.wallet.createWithKeyOf({ sourceWalletId: paper.id, name: 'Spot', marketType: 'SPOT' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('does not find the wallet of another user', async () => {
      const owner = await setup();
      const futures = await owner.caller.wallet.create(binanceWallet('FUTURES'));
      const stranger = await setup();

      await expect(stranger.caller.wallet.createWithKeyOf({ sourceWalletId: futures.id, name: 'Spot', marketType: 'SPOT' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(await storedWalletsOf(stranger.user.id)).toHaveLength(0);
    });
  });
});
