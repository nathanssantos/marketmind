import { createHmac, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { startLocalSpotAccountEndpoint } from '../helpers/local-spot-account-endpoint';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';
import { BinanceUserStreamService } from '../../services/binance/binance-user-stream';

const accountReads = vi.hoisted(() => ({ refreshSpotWalletBalance: vi.fn() }));

vi.mock('../../services/spot/spot-wallet-balance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/spot/spot-wallet-balance')>()),
  ...accountReads,
}));

const API_KEY = 'spotwallet';
const SUBSCRIBE = 'userDataStream.subscribe.signature';

const createSpotWallet = async (apiSecret = 'test-api-secret'): Promise<Wallet> => {
  const { user } = await createAuthenticatedUser();
  return createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', apiKey: encryptApiKey(API_KEY), apiSecret: encryptApiKey(apiSecret) });
};

const readBalance = async (walletId: string): Promise<number> => {
  const [stored] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
  return parseFloat(stored!.totalWalletBalance ?? stored!.currentBalance!);
};

const usdtBalance = (free: string, locked = '0') => ({ e: 'outboundAccountPosition', E: 1, u: 1, B: [{ a: 'USDT', f: free, l: locked }] });

describe('the account events of a live spot wallet', () => {
  let endpoint: Awaited<ReturnType<typeof startLocalSpotAccountEndpoint>>;
  let service: BinanceUserStreamService;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    endpoint = await startLocalSpotAccountEndpoint();
    service = new BinanceUserStreamService();
  });

  afterEach(async () => {
    service.stop();
    await endpoint.stop();
    vi.restoreAllMocks();
  });

  it.each([
    [
      'a key made by Binance',
      () => 'test-api-secret',
      (secret: string, payload: string, signature: string) => createHmac('sha256', secret).update(payload).digest('hex') === signature,
    ],
    [
      'a self-generated key',
      () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      (secret: string, payload: string, signature: string) => verify(null, Buffer.from(payload), createPublicKey(secret), Buffer.from(signature, 'base64')),
    ],
  ])('arrive with %s after one signed request', async (_name, createSecret, isSignedWith) => {
    const secret = createSecret();
    const wallet = await createSpotWallet(secret);

    await service.start();
    endpoint.send(usdtBalance('100', '20'));

    await vi.waitFor(async () => expect(await readBalance(wallet.id)).toBe(120));
    expect(endpoint.requests).toHaveLength(1);
    const { method, params: { apiKey, signature, timestamp } } = endpoint.requests[0]!;
    expect({ method, apiKey }).toEqual({ method: SUBSCRIBE, apiKey: API_KEY });
    expect(isSignedWith(secret, `apiKey=${apiKey}&timestamp=${timestamp}`, signature)).toBe(true);
  });

  it('arrive again after the connection drops', async () => {
    const wallet = await createSpotWallet();
    await service.start();

    endpoint.dropLiveSockets();
    await vi.waitFor(() => expect(endpoint.requests).toHaveLength(2), { timeout: 5_000 });
    await vi.waitFor(() => expect(accountReads.refreshSpotWalletBalance).toHaveBeenCalledWith(expect.objectContaining({ id: wallet.id })));
    await vi.waitFor(async () => {
      endpoint.send(usdtBalance('75'));
      expect(await readBalance(wallet.id)).toBe(75);
    });
  });

  it('are asked for again when the exchange ends them', async () => {
    await createSpotWallet();
    await service.start();

    endpoint.send({ e: 'eventStreamTerminated', E: 1 });

    await vi.waitFor(() => expect(endpoint.requests).toHaveLength(2));
    expect(endpoint.liveSockets()).toHaveLength(1);
  });

  it('leave a refused wallet unsubscribed, for the next sweep to try', async () => {
    const wallet = await createSpotWallet();
    endpoint.refuseTheKey();

    await service.start();
    expect(service.isWalletSubscribed(wallet.id)).toBe(false);
    await vi.waitFor(() => expect(endpoint.liveSockets()).toHaveLength(0));

    endpoint.refuseTheKey(false);
    await service.subscribeWallet(wallet);
    expect(service.isWalletSubscribed(wallet.id)).toBe(true);
  });

  it('are not asked for by a paper, a futures or an Interactive Brokers wallet', async () => {
    const { user } = await createAuthenticatedUser();
    const credentials = { userId: user.id, apiKey: encryptApiKey(API_KEY), apiSecret: encryptApiKey('secret') };
    await createTestWallet({ ...credentials, walletType: 'paper', marketType: 'SPOT' });
    await createTestWallet({ ...credentials, walletType: 'live', marketType: 'FUTURES' });
    const stocks = await createTestWallet({ ...credentials, walletType: 'live', marketType: 'SPOT' });
    await getTestDatabase().update(wallets).set({ exchange: 'INTERACTIVE_BROKERS' }).where(eq(wallets.id, stocks.id));

    await service.start();

    expect(endpoint.requests).toEqual([]);
  });

  it('book a deposit and a withdrawal of USDT and leave other coins alone', async () => {
    const wallet = await createSpotWallet();
    await service.start();
    const booked = async () => {
      const [row] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, wallet.id));
      return { deposits: Number(row?.totalDeposits), withdrawals: Number(row?.totalWithdrawals) };
    };

    endpoint.send({ e: 'balanceUpdate', E: 1, a: 'BTC', d: '5', T: 1 });
    endpoint.send({ e: 'balanceUpdate', E: 2, a: 'USDT', d: '0', T: 2 });
    endpoint.send({ e: 'balanceUpdate', E: 3, a: 'USDT', d: '25', T: 3 });
    await vi.waitFor(async () => expect(await booked()).toEqual({ deposits: 25, withdrawals: 0 }));

    endpoint.send({ e: 'balanceUpdate', E: 4, a: 'USDT', d: '-10', T: 4 });
    await vi.waitFor(async () => expect(await booked()).toEqual({ deposits: 25, withdrawals: 10 }));
  });

  it('stop when the wallet leaves the app', async () => {
    const wallet = await createSpotWallet();
    await service.start();

    service.unsubscribeWallet(wallet.id);

    await vi.waitFor(() => expect(endpoint.liveSockets()).toHaveLength(0));
    expect(service.isWalletSubscribed(wallet.id)).toBe(false);
  });
});
