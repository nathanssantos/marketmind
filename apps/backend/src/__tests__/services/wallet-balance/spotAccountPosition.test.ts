import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets } from '../../../db/schema';
import { handleOutboundAccountPosition, handleSpotBalanceUpdate } from '../../../services/user-stream/handle-spot-balance';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../../helpers/test-fixtures';

const rendererSocket = vi.hoisted(() => ({ emitWalletUpdate: vi.fn() }));

vi.mock('../../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

const EVENT_TIME = Date.UTC(2026, 0, 15, 12, 0, 0);
const FREE_USDT = '100';
const LOCKED_USDT = '50';
const SPOT_BALANCE = { currentBalance: 100, totalWalletBalance: 150 };

type StoredBalance = { currentBalance?: string | null; totalWalletBalance?: string | null };

const numbersOf = (balance: StoredBalance | undefined) => ({
  currentBalance: parseFloat(balance?.currentBalance ?? 'NaN'),
  totalWalletBalance: parseFloat(balance?.totalWalletBalance ?? 'NaN'),
});

describe('spot account position reported by the user stream', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    rendererSocket.emitWalletUpdate.mockClear();
  });

  it('stores and broadcasts the free USDT apart from the USDT reserved by orders', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({
      userId: user.id,
      walletType: 'live',
      marketType: 'SPOT',
      apiKey: 'live-key',
      apiSecret: 'live-secret',
      initialBalance: '90',
    });

    await handleOutboundAccountPosition(wallet.id, {
      e: 'outboundAccountPosition',
      E: EVENT_TIME,
      u: EVENT_TIME,
      B: [
        { a: 'USDT', f: FREE_USDT, l: LOCKED_USDT },
        { a: 'BTC', f: '0.01', l: '0' },
      ],
    });

    const [stored] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, wallet.id));
    expect(numbersOf(stored)).toEqual(SPOT_BALANCE);
    expect(rendererSocket.emitWalletUpdate).toHaveBeenCalledTimes(1);
    const [roomWalletId, payload] = rendererSocket.emitWalletUpdate.mock.calls[0] as [string, StoredBalance];
    expect(roomWalletId).toBe(wallet.id);
    expect(numbersOf(payload)).toEqual(SPOT_BALANCE);
  });

  it('counts a deposit once, whichever report arrives first', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', apiKey: 'live-key', apiSecret: 'live-secret', initialBalance: '90' });
    const position = { e: 'outboundAccountPosition' as const, E: EVENT_TIME, u: EVENT_TIME, B: [{ a: 'USDT', f: FREE_USDT, l: LOCKED_USDT }] };

    await handleOutboundAccountPosition(wallet.id, position);
    await handleSpotBalanceUpdate(wallet.id, { e: 'balanceUpdate', E: EVENT_TIME, a: 'USDT', d: '60', T: EVENT_TIME });

    const [stored] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, wallet.id));
    expect(numbersOf(stored)).toEqual(SPOT_BALANCE);
    expect(parseFloat(stored?.totalDeposits ?? 'NaN')).toBe(60);
  });
});
