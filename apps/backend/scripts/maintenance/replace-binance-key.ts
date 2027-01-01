import 'dotenv/config';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import { db } from '../../src/db';
import { wallets } from '../../src/db/schema';
import type { Wallet } from '../../src/db/schema';
import {
  createBinanceClient,
  createBinanceFuturesClient,
  createBinanceFuturesClientFromCredentials,
  createBinanceSpotClientFromCredentials,
} from '../../src/services/binance/binance-client';
import {
  encryptedKeyFor,
  generateOwnKeyPair,
  listKeyRefusals,
  readKeyReport,
  storedKeyOf,
  storedWalletKeySchema,
  storeWalletKey,
  type KeyReport,
} from '../../src/services/wallets/wallet-key-replacement';

const KEY_DIR = join(homedir(), '.marketmind');
const PRIVATE_KEY_FILE = join(KEY_DIR, 'binance-private-key.pem');
const PREVIOUS_KEY_FILE = join(KEY_DIR, 'previous-wallet-key.json');
const OWNER_ONLY_FILE = 0o600;
const OWNER_ONLY_DIR = 0o700;

const writeNewSecretFile = (file: string, content: string): void => {
  mkdirSync(KEY_DIR, { recursive: true, mode: OWNER_ONLY_DIR });
  chmodSync(KEY_DIR, OWNER_ONLY_DIR);
  writeFileSync(file, content, { mode: OWNER_ONLY_FILE, flag: 'wx' });
};

const askHidden = async (question: string): Promise<string> => {
  process.stdout.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const reader = createInterface({ input: process.stdin, output: silent, terminal: true });
  const answer = await new Promise<string>((resolve) => reader.question('', resolve));
  reader.close();
  process.stdout.write('\n');
  return answer.trim();
};

const findLiveFuturesWallet = async (): Promise<Wallet> => {
  const found = await db
    .select()
    .from(wallets)
    .where(and(eq(wallets.walletType, 'live'), eq(wallets.marketType, 'FUTURES'), eq(wallets.exchange, 'BINANCE')));
  const [wallet] = found;
  if (!wallet || found.length > 1) throw new Error(`Expected one live Binance futures wallet, found ${found.length}.`);
  return wallet;
};

const describe = (label: string, report: KeyReport): void => {
  console.log(`${label}:`);
  console.log(`  futures trading: ${report.canTradeFutures ? 'on' : 'OFF'}`);
  console.log(`  withdrawals: ${report.canWithdraw ? 'ON' : 'off'}`);
  console.log(`  address: ${report.isAddressRestricted ? 'only the listed ones' : 'any'}`);
  console.log(`  open positions: ${report.openPositions.join(', ') || 'none'}`);
};

const generate = async (): Promise<void> => {
  if (existsSync(PRIVATE_KEY_FILE)) throw new Error(`${PRIVATE_KEY_FILE} already exists. Nothing was changed.`);
  const { publicKey, privateKey } = generateOwnKeyPair();
  writeNewSecretFile(PRIVATE_KEY_FILE, privateKey);
  console.log(`Private key saved to ${PRIVATE_KEY_FILE}. Never share it.\n\nPublic key to register on Binance:\n\n${publicKey}`);
};

const checkNewKey = async (): Promise<{ wallet: Wallet; apiKey: string; apiSecret: string }> => {
  const wallet = await findLiveFuturesWallet();
  const apiSecret = readFileSync(PRIVATE_KEY_FILE, 'utf8');
  const apiKey = await askHidden('Paste the API Key Binance gave you and press Enter (it stays hidden): ');
  if (!apiKey) throw new Error('No API Key was given.');
  console.log(`Received ${apiKey.length} characters.`);

  const credentials = { apiKey, apiSecret, testnet: false };
  const next = await readKeyReport({
    spot: createBinanceSpotClientFromCredentials(credentials),
    futures: createBinanceFuturesClientFromCredentials(credentials),
  });
  describe('New key', next);

  const current = await readKeyReport({ spot: createBinanceClient(wallet), futures: createBinanceFuturesClient(wallet) });
  describe('Current key', current);

  const refusals = listKeyRefusals({ current, next });
  if (refusals.length > 0) throw new Error(refusals.join(' '));
  console.log('The new key works and belongs to the same account.');
  return { wallet, apiKey, apiSecret };
};

const check = async (): Promise<void> => {
  await checkNewKey();
  console.log('Nothing was changed in the app.');
};

const apply = async (): Promise<void> => {
  if (existsSync(PREVIOUS_KEY_FILE)) throw new Error(`${PREVIOUS_KEY_FILE} already exists. Nothing was changed.`);
  const { wallet, apiKey, apiSecret } = await checkNewKey();
  writeNewSecretFile(PREVIOUS_KEY_FILE, JSON.stringify(storedKeyOf(wallet)));
  await storeWalletKey(db, encryptedKeyFor(wallet.id, { apiKey, apiSecret }));
  console.log('Key replaced. Restart the app. To go back, run this script with "restore".');
};

const restore = async (): Promise<void> => {
  await storeWalletKey(db, storedWalletKeySchema.parse(JSON.parse(readFileSync(PREVIOUS_KEY_FILE, 'utf8'))));
  console.log('Previous key restored. Restart the app.');
};

const COMMANDS: Record<string, () => Promise<void>> = { generate, check, apply, restore };

const reasonOf = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return message ? `Binance refused: ${String(message)} (${String(code)})` : 'Unknown failure.';
};

const run = COMMANDS[process.argv[2] ?? ''];

if (!run) {
  console.error(`Use one of: ${Object.keys(COMMANDS).join(', ')}`);
  process.exit(1);
}

run().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(reasonOf(error));
    process.exit(1);
  },
);
