import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, scalpingConfig, tradeExecutions, wallets } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import { KEY_CHECK_TIMEOUT_MS } from '../../routers/wallet/exchange-key-check';
import { binanceApiCache, BinanceIpBannedError, BinanceNetworkOutageError } from '../../services/binance-api-cache';
import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { encryptApiKey } from '../../services/encryption';
import { KlineIndicatorManager } from '../../services/scalping/kline-indicator-manager';
import { getScalpingScheduler } from '../../services/scalping/scalping-scheduler';
import { appRouter } from '../../trpc/router';
import { generateEntityId } from '../../utils/id';
import { fakeBinance } from '../helpers/fake-binance-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import type { TestCaller } from '../helpers/test-caller';
import { createAuthenticatedContext } from '../helpers/test-context';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

vi.mock('../../services/binance-exchange-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-exchange-info')>()),
  getAvailableSymbols: async () => [SCALPED_SYMBOL],
}));

const SCALPED_SYMBOL = 'BTCUSDT';

const KEY_REFUSED = { code: -2015, message: 'Invalid API-key, IP, or permissions for action.' };
const KEY_MALFORMED = { code: -2014, message: 'API-key format invalid.' };

const FAILURES_THAT_ARE_NOT_A_REFUSED_KEY: Array<[string, () => Error | { code: number; message: string }]> = [
  ['a network error', () => Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })],
  ['an outage already known', () => new BinanceNetworkOutageError()],
  ['a banned address', () => new BinanceIpBannedError(60)],
  ['a clock error', () => ({ code: -1021, message: 'Timestamp for this request is outside of the recvWindow.' })],
  ['a bad signature', () => ({ code: -1022, message: 'Signature for this request is not valid.' })],
  ['an unknown key code', () => ({ code: -2008, message: 'Invalid Api-Key ID.' })],
];

const ENCRYPTED_KEYS = { apiKey: encryptApiKey('key-a'), apiSecret: encryptApiKey('secret-a') };

const signedIn = async () => {
  const { user, session } = await createAuthenticatedUser();
  return { user, session, caller: createAuthenticatedCaller(user, session) };
};

type SignedIn = Awaited<ReturnType<typeof signedIn>>;

const walletWithOpenTradeAndOrder = async (
  { user }: SignedIn,
  { marketType = 'FUTURES', exchange = 'BINANCE' }: { marketType?: 'SPOT' | 'FUTURES'; exchange?: 'BINANCE' | 'INTERACTIVE_BROKERS' } = {},
): Promise<Wallet> => {
  const created = await createTestWallet({ userId: user.id, walletType: 'live', marketType, ...ENCRYPTED_KEYS });
  const [wallet] = await getTestDatabase().update(wallets).set({ exchange }).where(eq(wallets.id, created.id)).returning();
  if (!wallet) throw new Error('Wallet was not stored');
  await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'open' });
  await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: '4071000001', type: 'LIMIT', status: 'NEW' });
  return wallet;
};

const startScalping = async (wallet: Wallet): Promise<void> => {
  vi.spyOn(KlineIndicatorManager.prototype, 'initialize').mockResolvedValue(undefined);
  await getTestDatabase().insert(scalpingConfig).values({
    id: generateEntityId(),
    userId: wallet.userId,
    walletId: wallet.id,
    symbols: JSON.stringify([SCALPED_SYMBOL]),
  });
  await getScalpingScheduler().startScalping(wallet.id);
};

const storedRowsOf = async (walletId: string) => {
  const db = getTestDatabase();
  return {
    wallets: await db.select().from(wallets).where(eq(wallets.id, walletId)),
    trades: await db.select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId)),
    orders: await db.select().from(orders).where(eq(orders.walletId, walletId)),
  };
};

const answerOverHttp = async ({ user, session }: SignedIn, input: { id: string; leaveExchangePositionsOpen?: boolean }) => {
  const response = await fetchRequestHandler({
    endpoint: '/trpc',
    req: new Request('http://localhost/trpc/wallet.delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
    router: appRouter,
    createContext: () => createAuthenticatedContext(user, session),
  });
  const body = (await response.json()) as { error: { message: string; code: number; data: Record<string, unknown> } };
  return { status: response.status, error: body.error };
};

const KEYS_OF_AN_ERROR_TODAY = ['code', 'httpStatus', 'path', 'stack'];

const expectRefusedAsStillTrading = async (caller: TestCaller, wallet: Wallet, leaveExchangePositionsOpen: boolean): Promise<void> => {
  const before = await storedRowsOf(wallet.id);

  await expect(caller.wallet.delete({ id: wallet.id, leaveExchangePositionsOpen })).rejects.toMatchObject({
    code: 'PRECONDITION_FAILED',
    message: expect.stringContaining('Close the positions and cancel the orders before deleting it'),
  });

  expect(await storedRowsOf(wallet.id)).toEqual(before);
};

describe('wallet.delete of a live wallet with open activity when Binance refuses its key', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await getTestDatabase().delete(scalpingConfig);
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await getTestDatabase().delete(scalpingConfig);
    await cleanupTables();
    fakeBinance.reset();
    vi.spyOn(binanceApiCache, 'markNetworkOutage').mockReturnValue(false);
    vi.spyOn(binanceApiCache, 'checkAndSetBan').mockReturnValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['FUTURES', 'futures-live/fapi/v3/account'],
    ['SPOT', 'spot-live/api/v3/account'],
  ] as const)('refuses first, keeps every row and asks a %s wallet its own account', async (marketType, endpoint) => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner, { marketType });
    fakeBinance.state.keyRejection = KEY_REFUSED;
    const before = await storedRowsOf(wallet.id);

    const { status, error } = await answerOverHttp(owner, { id: wallet.id });

    expect(status).toBe(412);
    expect(error.data).toMatchObject({ code: 'PRECONDITION_FAILED', refusal: 'EXCHANGE_KEY_REFUSED' });
    expect(fakeBinance.state.signedRequests).toEqual([endpoint]);
    expect(await storedRowsOf(wallet.id)).toEqual(before);
  });

  it.each([KEY_REFUSED, KEY_MALFORMED])('deletes the wallet and its rows once confirmed, for code $code', async (rejection) => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner);
    fakeBinance.state.keyRejection = rejection;

    const result = await owner.caller.wallet.delete({ id: wallet.id, leaveExchangePositionsOpen: true });

    expect(result).toEqual({ success: true });
    expect(await storedRowsOf(wallet.id)).toEqual({ wallets: [], trades: [], orders: [] });
    expect(fakeBinance.state.futuresOrders).toEqual([]);
  });

  it.each([false, true])('refuses as today while the key works, confirmed: %s', async (confirmed) => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner);

    await expectRefusedAsStillTrading(owner.caller, wallet, confirmed);

    expect(fakeBinance.state.signedRequests).toEqual(['futures-live/fapi/v3/account']);
  });

  it.each(
    FAILURES_THAT_ARE_NOT_A_REFUSED_KEY.flatMap(([name, failure]) => [false, true].map((confirmed) => [name, confirmed, failure] as const)),
  )('refuses as today on %s, confirmed: %s', async (_name, confirmed, failure) => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner);
    fakeBinance.state.keyRejection = failure() as Error;

    await expectRefusedAsStillTrading(owner.caller, wallet, confirmed);
  });

  it.each([false, true])('refuses as today when Binance never answers, confirmed: %s', async (confirmed) => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner);
    fakeBinance.state.isSilent = true;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const refusal = expectRefusedAsStillTrading(owner.caller, wallet, confirmed);

    await vi.waitFor(() => expect(fakeBinance.state.signedRequests).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(KEY_CHECK_TIMEOUT_MS);

    await refusal;
  });

  it('refuses an Interactive Brokers wallet as today without asking Binance', async () => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner, { exchange: 'INTERACTIVE_BROKERS' });
    fakeBinance.state.keyRejection = KEY_REFUSED;

    await expectRefusedAsStillTrading(owner.caller, wallet, true);

    expect(fakeBinance.state.signedRequests).toEqual([]);
  });

  it('deletes a wallet with nothing open without asking Binance', async () => {
    const owner = await signedIn();
    const wallet = await createTestWallet({ userId: owner.user.id, walletType: 'live', marketType: 'FUTURES', ...ENCRYPTED_KEYS });

    await owner.caller.wallet.delete({ id: wallet.id });

    expect(fakeBinance.state.signedRequests).toEqual([]);
    expect((await storedRowsOf(wallet.id)).wallets).toEqual([]);
  });

  it('closes the user stream and stops the scalping session of the deleted wallet', async () => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner);
    await binanceFuturesUserStreamService.subscribeWallet(wallet);
    await startScalping(wallet);
    expect(getScalpingScheduler().isRunning(wallet.id)).toBe(true);
    fakeBinance.state.keyRejection = KEY_REFUSED;

    await owner.caller.wallet.delete({ id: wallet.id, leaveExchangePositionsOpen: true });

    expect(binanceFuturesUserStreamService.isWalletSubscribed(wallet.id)).toBe(false);
    expect(fakeBinance.state.openUserDataStreams).toEqual([]);
    expect(getScalpingScheduler().isRunning(wallet.id)).toBe(false);
  });

  it('keeps the exact shape of every other error', async () => {
    const owner = await signedIn();
    const wallet = await walletWithOpenTradeAndOrder(owner);

    const stillTrading = await answerOverHttp(owner, { id: wallet.id });
    const notFound = await answerOverHttp(owner, { id: 'no-such-wallet' });

    expect(Object.keys(stillTrading.error).sort()).toEqual(['code', 'data', 'message']);
    expect(Object.keys(stillTrading.error.data).sort()).toEqual(KEYS_OF_AN_ERROR_TODAY);
    expect(stillTrading.error.data).toMatchObject({ code: 'PRECONDITION_FAILED', httpStatus: 412, path: 'wallet.delete' });
    expect(Object.keys(notFound.error.data).sort()).toEqual(KEYS_OF_AN_ERROR_TODAY);
    expect(notFound.error).toMatchObject({ message: 'Wallet not found', data: { code: 'NOT_FOUND', httpStatus: 404 } });
  });
});
