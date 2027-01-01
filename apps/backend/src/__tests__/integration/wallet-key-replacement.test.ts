import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { wallets } from '../../db/schema';
import { decryptApiKey, encryptApiKey } from '../../services/account/encryption';
import {
  encryptedKeyFor,
  generateOwnKeyPair,
  storedKeyOf,
  storedWalletKeySchema,
  storeWalletKey,
} from '../../services/wallets/wallet-key-replacement';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

describe('wallet key replacement', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);
  beforeEach(cleanupTables);

  const createLiveWallet = (userId: string) =>
    createTestWallet({
      userId,
      walletType: 'live',
      apiKey: encryptApiKey('old key'),
      apiSecret: encryptApiKey('old secret'),
    });

  const readWallets = async () =>
    new Map((await getTestDatabase().select().from(wallets)).map((wallet) => [wallet.id, wallet]));

  it('replaces only the key of that wallet and brings the previous one back exactly', async () => {
    const db = getTestDatabase();
    const { user } = await createAuthenticatedUser();
    const wallet = await createLiveWallet(user.id);
    const otherWallet = await createLiveWallet(user.id);
    const previous = storedWalletKeySchema.parse(JSON.parse(JSON.stringify(storedKeyOf(wallet))));
    const { privateKey } = generateOwnKeyPair();

    await storeWalletKey(db, encryptedKeyFor(wallet.id, { apiKey: 'new key', apiSecret: privateKey }));

    const replaced = await readWallets();
    const { apiKeyEncrypted, apiSecretEncrypted, updatedAt, ...rest } = replaced.get(wallet.id)!;
    expect(decryptApiKey(apiKeyEncrypted)).toBe('new key');
    expect(decryptApiKey(apiSecretEncrypted)).toBe(privateKey);
    expect(updatedAt).toBeInstanceOf(Date);
    expect(wallet).toMatchObject(rest);
    expect(replaced.get(otherWallet.id)).toEqual(otherWallet);

    await storeWalletKey(db, previous);

    expect(storedKeyOf((await readWallets()).get(wallet.id)!)).toEqual(previous);
  });

  it('fails when the wallet does not exist', async () => {
    const key = encryptedKeyFor('missing', { apiKey: 'a', apiSecret: 'b' });
    await expect(storeWalletKey(getTestDatabase(), key)).rejects.toThrow('The wallet was not found');
  });
});
