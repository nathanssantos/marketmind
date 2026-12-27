import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets } from '../../../db/schema';
import { handleOutboundAccountPosition } from '../../../services/user-stream/handle-spot-balance';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../../helpers/test-fixtures';

const rendererSocket = vi.hoisted(() => ({ emitWalletUpdate: vi.fn() }));

vi.mock('../../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

const EVENT_TIME = Date.UTC(2026, 0, 15, 12, 0, 0);
const FREE_USDT = '100';
const LOCKED_USDT = '50';
const SPOT_USDT_BALANCE = 150;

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

  it('broadcasts the stored balance under the key the renderer merges', async () => {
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
    expect(parseFloat(stored?.currentBalance ?? 'NaN')).toBe(SPOT_USDT_BALANCE);
    expect(rendererSocket.emitWalletUpdate).toHaveBeenCalledTimes(1);
    const [roomWalletId, payload] = rendererSocket.emitWalletUpdate.mock.calls[0] as [string, { currentBalance?: string }];
    expect(roomWalletId).toBe(wallet.id);
    expect(parseFloat(payload.currentBalance ?? 'NaN')).toBe(SPOT_USDT_BALANCE);
  });
});
