import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { wallets } from '../../db/schema';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

vi.mock('../../services/binance/binance-futures-client', async () => {
  const actual = await vi.importActual<typeof import('../../services/binance/binance-futures-client')>(
    '../../services/binance/binance-futures-client',
  );
  return {
    ...actual,
    createBinanceFuturesClient: vi.fn(() => ({}) as never),
    getIncomeHistory: vi.fn(),
  };
});

vi.mock('../../services/startup-audit', async () => {
  const actual = await vi.importActual<typeof import('../../services/startup-audit')>('../../services/startup-audit');
  return { ...actual, runStartupAudit: vi.fn().mockResolvedValue([]) };
});

const { getIncomeHistory } = await import('../../services/binance/binance-futures-client');

const DEPOSIT_AMOUNT = 1000;
const WITHDRAWAL_AMOUNT = 300;
const TRANSFER_DELAY_AFTER_WALLET_CREATION_MS = 60_000;

const createLiveFuturesWalletWithTransferHistory = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'live-key',
    apiSecret: 'live-secret',
  });
  const transferTime = wallet.createdAt.getTime() + TRANSFER_DELAY_AFTER_WALLET_CREATION_MS;

  vi.mocked(getIncomeHistory).mockResolvedValue([
    { tranId: 900001, incomeType: 'TRANSFER', income: String(DEPOSIT_AMOUNT), asset: 'USDT', time: transferTime, info: '', tradeId: '' },
    { tranId: 900002, incomeType: 'TRANSFER', income: String(-WITHDRAWAL_AMOUNT), asset: 'USDT', time: transferTime + 1, info: '', tradeId: '' },
  ]);

  return { caller: createAuthenticatedCaller(user, session), walletId: wallet.id };
};

const readTransferTotals = async (walletId: string) => {
  const [row] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
  return {
    totalDeposits: parseFloat(row?.totalDeposits ?? 'NaN'),
    totalWithdrawals: parseFloat(row?.totalWithdrawals ?? 'NaN'),
  };
};

describe('wallet income resync', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.mocked(getIncomeHistory).mockReset();
  });

  it('fullResyncIncome leaves total deposits and withdrawals unchanged when it runs a second time', async () => {
    const { caller, walletId } = await createLiveFuturesWalletWithTransferHistory();

    await caller.wallet.fullResyncIncome({ id: walletId });
    const afterFirstRun = await readTransferTotals(walletId);

    await caller.wallet.fullResyncIncome({ id: walletId });
    const afterSecondRun = await readTransferTotals(walletId);

    expect(afterFirstRun).toEqual({ totalDeposits: DEPOSIT_AMOUNT, totalWithdrawals: WITHDRAWAL_AMOUNT });
    expect(afterSecondRun).toEqual({ totalDeposits: DEPOSIT_AMOUNT, totalWithdrawals: WITHDRAWAL_AMOUNT });
  });

  it('runFullAudit leaves total deposits and withdrawals unchanged when it runs a second time', async () => {
    const { caller, walletId } = await createLiveFuturesWalletWithTransferHistory();

    await caller.wallet.runFullAudit({ id: walletId });
    const afterFirstRun = await readTransferTotals(walletId);

    await caller.wallet.runFullAudit({ id: walletId });
    const afterSecondRun = await readTransferTotals(walletId);

    expect(afterFirstRun).toEqual({ totalDeposits: DEPOSIT_AMOUNT, totalWithdrawals: WITHDRAWAL_AMOUNT });
    expect(afterSecondRun).toEqual({ totalDeposits: DEPOSIT_AMOUNT, totalWithdrawals: WITHDRAWAL_AMOUNT });
  });
});
