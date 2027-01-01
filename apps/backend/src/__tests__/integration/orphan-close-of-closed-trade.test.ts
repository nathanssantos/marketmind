import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const exchange = {
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAllOpenOrders: vi.fn(),
  getOpenAlgoOrders: vi.fn(),
  getAccountTrades: vi.fn(),
};
const emitPositionClosed = vi.fn();
const emitOrderUpdate = vi.fn();
const refreshWalletBalance = vi.fn();

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: () => exchange,
}));

vi.mock('../../services/wallets/wallet-snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/wallets/wallet-snapshot')>()),
  syncAndBroadcastLiveWalletSnapshot: async () => {
    refreshWalletBalance();
    return null;
  },
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate,
    emitWalletUpdate: vi.fn(),
    emitRiskAlert: vi.fn(),
    emitPositionClosed,
  }),
}));

import { PositionSyncService } from '../../services/position-sync/position-sync';
import { runStartupAudit } from '../../services/startup-audit';

const SYMBOL = 'BTCUSDT';
const OPENED_AT = new Date(Date.now() - 60 * 60 * 1000);
const CLOSED_BY_THE_USER = {
  status: 'closed',
  exitSource: 'MANUAL',
  exitReason: 'MANUAL_CLOSE',
  exitPrice: '51000.00000000',
  pnl: '9.50000000',
  fees: '0.50000000',
} as const;

const createOpenTrade = async (): Promise<{ wallet: Wallet; executionId: string }> => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
  const execution = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG' });
  await getTestDatabase().update(tradeExecutions).set({ openedAt: OPENED_AT }).where(eq(tradeExecutions.id, execution.id));
  return { wallet, executionId: execution.id };
};

const readTrade = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!row) throw new Error(`Execution ${executionId} not found`);
  const { status, exitSource, exitReason, exitPrice, pnl, fees } = row;
  return { status, exitSource, exitReason, exitPrice, pnl, fees };
};

const closingTrade = {
  symbol: SYMBOL,
  id: 1,
  orderId: 1,
  side: 'SELL',
  price: '50500',
  qty: '0.01',
  realizedPnl: '5',
  quoteQty: '505',
  commission: '0.2',
  commissionAsset: 'USDT',
  time: Date.now(),
  buyer: false,
  maker: false,
};

const letTheUserCloseTheTradeWhileItsFillsAreRead = (executionId: string): void => {
  exchange.getAccountTrades.mockImplementation(async () => {
    await getTestDatabase()
      .update(tradeExecutions)
      .set({ ...CLOSED_BY_THE_USER, closedAt: new Date() })
      .where(eq(tradeExecutions.id, executionId));
    return [closingTrade];
  });
};

const auditPositionsOf = async (wallet: Wallet) => {
  const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });
  expect(summary?.errors).toEqual([]);
  return summary;
};

describe('a trade with no position on the exchange that is closed while the app reads its fills', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.getPositionsV3.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [], assets: [] });
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getOpenAlgoOrders.mockResolvedValue([]);
    exchange.getAccountTrades.mockResolvedValue([closingTrade]);
  });

  it('keeps the exit the user gave it, and position sync sends no second close and refreshes no balance', async () => {
    const { wallet, executionId } = await createOpenTrade();
    letTheUserCloseTheTradeWhileItsFillsAreRead(executionId);

    const result = await new PositionSyncService().syncWallet(wallet);

    expect(result.errors).toEqual([]);
    expect(result.changes.orphanedPositions).toEqual([]);
    expect(result.detailedOrphaned).toEqual([]);
    expect(await readTrade(executionId)).toEqual(CLOSED_BY_THE_USER);
    expect(emitPositionClosed).not.toHaveBeenCalled();
    expect(emitOrderUpdate).not.toHaveBeenCalled();
    expect(refreshWalletBalance).not.toHaveBeenCalled();
  });

  it('keeps the exit the user gave it, and the audit does not count it as fixed', async () => {
    const { wallet, executionId } = await createOpenTrade();
    letTheUserCloseTheTradeWhileItsFillsAreRead(executionId);

    const summary = await auditPositionsOf(wallet);

    expect(await readTrade(executionId)).toEqual(CLOSED_BY_THE_USER);
    expect(summary?.fixed).toBe(0);
  });

  it('is closed by position sync, with one close event and one balance refresh, when nobody else closed it', async () => {
    const { wallet, executionId } = await createOpenTrade();

    const result = await new PositionSyncService().syncWallet(wallet);

    expect(result.changes.orphanedPositions).toEqual([executionId]);
    expect(result.detailedOrphaned).toHaveLength(1);
    expect(await readTrade(executionId)).toMatchObject({ status: 'closed', exitSource: 'SYNC', exitReason: 'ORPHANED_POSITION' });
    expect(emitPositionClosed).toHaveBeenCalledTimes(1);
    expect(refreshWalletBalance).toHaveBeenCalledTimes(1);
  });

  it('is closed by the audit when nobody else closed it', async () => {
    const { wallet, executionId } = await createOpenTrade();

    const summary = await auditPositionsOf(wallet);

    expect(await readTrade(executionId)).toMatchObject({ status: 'closed', exitSource: 'AUDIT', exitReason: 'AUDIT_SYNC' });
    expect(summary?.fixed).toBe(1);
  });
});
