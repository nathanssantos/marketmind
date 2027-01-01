import { generateKeyPairSync } from 'node:crypto';
import type { MainClient, USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { db as appDatabase } from '../../db';
import { wallets, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../account/encryption';

export const KEY_REFUSALS = {
  OTHER_ACCOUNT: 'The new key belongs to a different Binance account.',
  CANNOT_TRADE_FUTURES: 'The new key does not have "Enable Futures" turned on.',
  CAN_WITHDRAW: 'The new key can withdraw funds. Turn off "Enable Withdrawals" on Binance.',
} as const;

const permissionsSchema = z.object({
  ipRestrict: z.boolean(),
  enableFutures: z.boolean(),
  enableWithdrawals: z.boolean(),
});

const accountSchema = z.object({ uid: z.number() });

const futuresAccountSchema = z.object({
  positions: z.array(z.object({ symbol: z.string(), positionAmt: z.coerce.number() })),
});

export interface KeyClients {
  spot: Pick<MainClient, 'getApiKeyPermissions' | 'getAccountInformation'>;
  futures: Pick<USDMClient, 'getAccountInformationV3'>;
}

export interface KeyReport {
  accountId: number;
  isAddressRestricted: boolean;
  canTradeFutures: boolean;
  canWithdraw: boolean;
  openPositions: string[];
}

export const generateOwnKeyPair = (): { publicKey: string; privateKey: string } =>
  generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

export const readKeyReport = async ({ spot, futures }: KeyClients): Promise<KeyReport> => {
  const [permissions, account, futuresAccount] = await Promise.all([
    spot.getApiKeyPermissions().then((answer) => permissionsSchema.parse(answer)),
    spot.getAccountInformation().then((answer) => accountSchema.parse(answer)),
    futures.getAccountInformationV3().then((answer) => futuresAccountSchema.parse(answer)),
  ]);

  return {
    accountId: account.uid,
    isAddressRestricted: permissions.ipRestrict,
    canTradeFutures: permissions.enableFutures,
    canWithdraw: permissions.enableWithdrawals,
    openPositions: futuresAccount.positions
      .filter(({ positionAmt }) => positionAmt !== 0)
      .map(({ symbol, positionAmt }) => `${symbol} ${positionAmt}`),
  };
};

export const listKeyRefusals = ({ current, next }: { current: KeyReport; next: KeyReport }): string[] => [
  ...(current.accountId === next.accountId ? [] : [KEY_REFUSALS.OTHER_ACCOUNT]),
  ...(next.canTradeFutures ? [] : [KEY_REFUSALS.CANNOT_TRADE_FUTURES]),
  ...(next.canWithdraw ? [KEY_REFUSALS.CAN_WITHDRAW] : []),
];

type Database = Pick<typeof appDatabase, 'update'>;

export const storedWalletKeySchema = z.object({
  walletId: z.string(),
  apiKeyEncrypted: z.string().min(1),
  apiSecretEncrypted: z.string().min(1),
});

export type StoredWalletKey = z.infer<typeof storedWalletKeySchema>;

export const storedKeyOf = ({ id, apiKeyEncrypted, apiSecretEncrypted }: Wallet): StoredWalletKey => ({
  walletId: id,
  apiKeyEncrypted,
  apiSecretEncrypted,
});

export const encryptedKeyFor = (
  walletId: string,
  { apiKey, apiSecret }: { apiKey: string; apiSecret: string },
): StoredWalletKey => ({
  walletId,
  apiKeyEncrypted: encryptApiKey(apiKey),
  apiSecretEncrypted: encryptApiKey(apiSecret),
});

export const storeWalletKey = async (database: Database, key: StoredWalletKey): Promise<void> => {
  const { walletId, apiKeyEncrypted, apiSecretEncrypted } = key;
  const stored = await database
    .update(wallets)
    .set({ apiKeyEncrypted, apiSecretEncrypted, updatedAt: new Date() })
    .where(eq(wallets.id, walletId))
    .returning({ id: wallets.id });
  if (stored.length !== 1) throw new Error('The wallet was not found. Nothing was changed.');
};
