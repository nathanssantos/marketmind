import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { incomeEvents, wallets } from '../../../db/schema';
import { applyTransferDelta } from '../../../services/wallet-balance';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../../helpers/test-fixtures';

const rendererSocket = vi.hoisted(() => ({ emitWalletUpdate: vi.fn() }));

vi.mock('../../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

describe('applyTransferDelta', () => {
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

  it('applies a deposit (positive delta): bumps balance + totalDeposits, inserts synthetic TRANSFER income event', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', initialBalance: '100' });
    const db = getTestDatabase();

    const result = await applyTransferDelta({
      walletId: wallet.id,
      userId: user.id,
      asset: 'USDT',
      deltaAmount: 25,
      eventTime: Date.now(),
      reason: 'BALANCE_UPDATE',
    });

    expect(result).not.toBeNull();
    expect(result?.depositsAdded).toBe(25);
    expect(result?.withdrawalsAdded).toBe(0);

    const [updated] = await db.select().from(wallets).where(eq(wallets.id, wallet.id));
    expect(parseFloat(updated?.currentBalance ?? '0')).toBe(125);
    expect(parseFloat(updated?.totalDeposits ?? '0')).toBe(25);
    expect(parseFloat(updated?.totalWithdrawals ?? '0')).toBe(0);
    expect(updated?.lastTransferSyncAt).toBeInstanceOf(Date);

    const rows = await db
      .select()
      .from(incomeEvents)
      .where(and(eq(incomeEvents.walletId, wallet.id), eq(incomeEvents.incomeType, 'TRANSFER')));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.binanceTranId).toBeLessThan(0);
    expect(parseFloat(rows[0]?.amount ?? '0')).toBe(25);
    expect(rows[0]?.info).toContain('realtime');
  });

  it('applies a withdrawal (negative delta): bumps totalWithdrawals, leaves totalDeposits alone', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', initialBalance: '100' });
    const db = getTestDatabase();

    const result = await applyTransferDelta({
      walletId: wallet.id,
      userId: user.id,
      asset: 'USDT',
      deltaAmount: -10,
      eventTime: Date.now(),
      reason: 'BALANCE_UPDATE',
    });

    expect(result?.depositsAdded).toBe(0);
    expect(result?.withdrawalsAdded).toBe(10);

    const [updated] = await db.select().from(wallets).where(eq(wallets.id, wallet.id));
    expect(parseFloat(updated?.currentBalance ?? '0')).toBe(90);
    expect(parseFloat(updated?.totalDeposits ?? '0')).toBe(0);
    expect(parseFloat(updated?.totalWithdrawals ?? '0')).toBe(10);
  });

  it('overrides currentBalance when newBalance is provided (futures ACCOUNT_UPDATE path)', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', initialBalance: '500' });
    const db = getTestDatabase();

    await applyTransferDelta({
      walletId: wallet.id,
      userId: user.id,
      asset: 'USDT',
      deltaAmount: 50,
      newBalance: 600,
      eventTime: Date.now(),
      reason: 'DEPOSIT',
    });

    const [updated] = await db.select().from(wallets).where(eq(wallets.id, wallet.id));
    expect(parseFloat(updated?.currentBalance ?? '0')).toBe(600);
    expect(parseFloat(updated?.totalDeposits ?? '0')).toBe(50);
  });

  describe('total wallet balance', () => {
    const createLiveWalletWithBalances = async (balances: { currentBalance: string; totalWalletBalance: string | null }) => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'live', initialBalance: balances.currentBalance });
      await getTestDatabase()
        .update(wallets)
        .set({ totalWalletBalance: balances.totalWalletBalance })
        .where(eq(wallets.id, wallet.id));
      return { userId: user.id, walletId: wallet.id };
    };

    const readBalances = async (walletId: string) => {
      const [row] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
      return {
        currentBalance: parseFloat(row?.currentBalance ?? 'NaN'),
        totalWalletBalance: row?.totalWalletBalance === null ? null : parseFloat(row?.totalWalletBalance ?? 'NaN'),
      };
    };

    it('takes the exchange balance in both columns when the exchange reports it', async () => {
      const { userId, walletId } = await createLiveWalletWithBalances({ currentBalance: '500', totalWalletBalance: '480' });

      await applyTransferDelta({
        walletId,
        userId,
        asset: 'USDT',
        deltaAmount: 100,
        newBalance: 600,
        eventTime: Date.now(),
        reason: 'DEPOSIT',
      });

      expect(await readBalances(walletId)).toEqual({ currentBalance: 600, totalWalletBalance: 600 });
    });

    it('fills an empty total with the exchange balance when the exchange reports it', async () => {
      const { userId, walletId } = await createLiveWalletWithBalances({ currentBalance: '500', totalWalletBalance: null });

      await applyTransferDelta({
        walletId,
        userId,
        asset: 'USDT',
        deltaAmount: 100,
        newBalance: 600,
        eventTime: Date.now(),
        reason: 'DEPOSIT',
      });

      expect(await readBalances(walletId)).toEqual({ currentBalance: 600, totalWalletBalance: 600 });
    });

    it('moves both columns by a deposit when only the amount is known', async () => {
      const { userId, walletId } = await createLiveWalletWithBalances({ currentBalance: '100', totalWalletBalance: '100' });

      await applyTransferDelta({
        walletId,
        userId,
        asset: 'USDT',
        deltaAmount: 25,
        eventTime: Date.now(),
        reason: 'BALANCE_UPDATE',
      });

      expect(await readBalances(walletId)).toEqual({ currentBalance: 125, totalWalletBalance: 125 });
    });

    it('moves both columns by a withdrawal when only the amount is known', async () => {
      const { userId, walletId } = await createLiveWalletWithBalances({ currentBalance: '100', totalWalletBalance: '100' });

      await applyTransferDelta({
        walletId,
        userId,
        asset: 'USDT',
        deltaAmount: -10,
        eventTime: Date.now(),
        reason: 'BALANCE_UPDATE',
      });

      expect(await readBalances(walletId)).toEqual({ currentBalance: 90, totalWalletBalance: 90 });
    });

    it.each([
      ['the exchange reports the balance', { newBalance: 600 }, 600],
      ['only the amount is known', {}, 525],
    ])('broadcasts the stored balances under the keys the renderer merges when %s', async (_case, exchangeReport, expectedBalance) => {
      const { userId, walletId } = await createLiveWalletWithBalances({ currentBalance: '500', totalWalletBalance: '500' });

      await applyTransferDelta({
        walletId,
        userId,
        asset: 'USDT',
        deltaAmount: 25,
        eventTime: Date.now(),
        reason: 'DEPOSIT',
        ...exchangeReport,
      });

      expect(rendererSocket.emitWalletUpdate).toHaveBeenCalledTimes(1);
      const [roomWalletId, payload] = rendererSocket.emitWalletUpdate.mock.calls[0] as [
        string,
        { currentBalance?: string; totalWalletBalance?: string },
      ];
      expect(roomWalletId).toBe(walletId);
      expect(parseFloat(payload.currentBalance ?? 'NaN')).toBe(expectedBalance);
      expect(parseFloat(payload.totalWalletBalance ?? 'NaN')).toBe(expectedBalance);
    });

    it('starts an empty total from the stored balance when only the amount is known', async () => {
      const { userId, walletId } = await createLiveWalletWithBalances({ currentBalance: '100', totalWalletBalance: null });

      await applyTransferDelta({
        walletId,
        userId,
        asset: 'USDT',
        deltaAmount: 25,
        eventTime: Date.now(),
        reason: 'BALANCE_UPDATE',
      });

      expect(await readBalances(walletId)).toEqual({ currentBalance: 125, totalWalletBalance: 125 });
    });
  });

  it('no-ops on zero delta', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', initialBalance: '100' });
    const db = getTestDatabase();

    const result = await applyTransferDelta({
      walletId: wallet.id,
      userId: user.id,
      asset: 'USDT',
      deltaAmount: 0,
      eventTime: Date.now(),
      reason: 'BALANCE_UPDATE',
    });

    expect(result).toBeNull();

    const rows = await db
      .select()
      .from(incomeEvents)
      .where(eq(incomeEvents.walletId, wallet.id));
    expect(rows).toHaveLength(0);
  });
});
