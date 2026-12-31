import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { tradeExecutions, wallets } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => ({
  openBinanceFuturesClient: vi.fn(),
  getPositions: vi.fn(),
  getOpenOrders: vi.fn(),
  getOpenAlgoOrders: vi.fn(),
  getAccountInfo: vi.fn(),
  getAllTradeFeesForPosition: vi.fn(),
  getMarkPrice: vi.fn(),
}));

vi.mock('../../services/binance/binance-futures-client', async () => {
  const actual = await vi.importActual<typeof import('../../services/binance/binance-futures-client')>(
    '../../services/binance/binance-futures-client',
  );
  return {
    ...actual,
    createBinanceFuturesClient: exchange.openBinanceFuturesClient,
    getPositions: exchange.getPositions,
    getOpenOrders: exchange.getOpenOrders,
    getOpenAlgoOrders: exchange.getOpenAlgoOrders,
    getAccountInfo: exchange.getAccountInfo,
    getAllTradeFeesForPosition: exchange.getAllTradeFeesForPosition,
  };
});

vi.mock('../../services/binance/binance-futures-data', () => ({
  getBinanceFuturesDataService: () => ({ getMarkPrice: exchange.getMarkPrice }),
}));

const { runStartupAudit } = await import('../../services/startup-audit');

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = 50000;
const EXIT_PRICE = 51000;
const POSITION_QUANTITY = '0.1';
const REALIZED_PNL = 100;
const STORED_BALANCE = '10000';
const HOUR_MS = TIME_MS.HOUR;
const NO_THROTTLE_MS = 0;

type WalletKind = 'live futures' | 'paper futures' | 'live spot' | 'Interactive Brokers';

const walletOptionsByKind: Record<WalletKind, Partial<Parameters<typeof createTestWallet>[0]>> = {
  'live futures': { walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' },
  'paper futures': { walletType: 'paper', marketType: 'FUTURES' },
  'live spot': { walletType: 'live', marketType: 'SPOT', apiKey: 'live-key', apiSecret: 'live-secret' },
  'Interactive Brokers': {
    walletType: 'live',
    marketType: 'SPOT',
    exchange: 'INTERACTIVE_BROKERS',
    apiKey: 'gateway-host',
    apiSecret: 'gateway-port',
  },
};

const createWallet = async (kind: WalletKind, storedBalance = STORED_BALANCE) => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, initialBalance: storedBalance, ...walletOptionsByKind[kind] });
  return { userId: user.id, wallet };
};

const insertOrphanedOpenExecution = async (
  userId: string,
  walletId: string,
  marketType: 'FUTURES' | 'SPOT' = 'FUTURES',
  partialClosePnl = '0',
) => {
  const id = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id,
    userId,
    walletId,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: String(ENTRY_PRICE),
    quantity: POSITION_QUANTITY,
    entryFee: '2',
    partialClosePnl,
    status: 'open',
    marketType,
    leverage: 10,
    openedAt: new Date(Date.now() - HOUR_MS),
  });
  return id;
};

const insertClosedExecutionWithoutFees = async (userId: string, walletId: string, marketType: 'FUTURES' | 'SPOT' = 'FUTURES') => {
  const id = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id,
    userId,
    walletId,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: String(ENTRY_PRICE),
    exitPrice: String(EXIT_PRICE),
    quantity: POSITION_QUANTITY,
    pnl: String(REALIZED_PNL),
    fees: '0',
    entryFee: '0',
    exitFee: '0',
    status: 'closed',
    marketType,
    leverage: 10,
    openedAt: new Date(Date.now() - 2 * HOUR_MS),
    closedAt: new Date(Date.now() - HOUR_MS),
  });
  return id;
};

const exchangeChargedFees = (entryFee: number, exitFee: number) =>
  exchange.getAllTradeFeesForPosition.mockResolvedValue({
    entryFee,
    exitFee,
    totalFees: entryFee + exitFee,
    entryPrice: ENTRY_PRICE,
    exitPrice: EXIT_PRICE,
    realizedPnl: REALIZED_PNL,
  });

const exchangeReportsBalance = (balance: string) =>
  exchange.getAccountInfo.mockResolvedValue({ totalWalletBalance: balance, availableBalance: balance });

const readBalances = async (walletId: string) => {
  const [row] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
  return {
    currentBalance: parseFloat(row?.currentBalance ?? 'NaN'),
    totalWalletBalance: row?.totalWalletBalance === null ? null : parseFloat(row?.totalWalletBalance ?? 'NaN'),
  };
};

const readExecution = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  return row;
};

describe('audit of a live futures wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await cleanupTables();
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.openBinanceFuturesClient.mockReturnValue({});
    exchange.getPositions.mockResolvedValue([]);
    exchange.getOpenOrders.mockResolvedValue([]);
    exchange.getOpenAlgoOrders.mockResolvedValue([]);
    exchange.getMarkPrice.mockResolvedValue({ markPrice: EXIT_PRICE });
    exchange.getAllTradeFeesForPosition.mockResolvedValue(null);
    exchangeReportsBalance(STORED_BALANCE);
  });

  it('closes an orphaned execution without adding its PnL to the stored balance', async () => {
    const { userId, wallet } = await createWallet('live futures');
    const orphanId = await insertOrphanedOpenExecution(userId, wallet.id);
    exchangeChargedFees(2, 2.04);

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

    const orphan = await readExecution(orphanId);
    expect(summary?.fixed).toBe(1);
    expect(orphan?.status).toBe('closed');
    expect(orphan?.exitReason).toBe('AUDIT_SYNC');
    expect(await readBalances(wallet.id)).toEqual({ currentBalance: 10000, totalWalletBalance: null });
  });

  it('corrects the fees and PnL of a closed execution without adding the difference to the stored balance', async () => {
    const { userId, wallet } = await createWallet('live futures');
    const closedId = await insertClosedExecutionWithoutFees(userId, wallet.id);
    exchangeChargedFees(2, 2.04);

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['fees'], feesRateMs: NO_THROTTLE_MS });

    const closed = await readExecution(closedId);
    expect(summary?.fixed).toBe(1);
    expect(parseFloat(closed?.fees ?? 'NaN')).toBeCloseTo(4.04, 8);
    expect(parseFloat(closed?.pnl ?? 'NaN')).toBeCloseTo(95.96, 8);
    expect(await readBalances(wallet.id)).toEqual({ currentBalance: 10000, totalWalletBalance: null });
  });

  it('keeps a fee correction below the balance tolerance out of the stored balance', async () => {
    const { userId, wallet } = await createWallet('live futures');
    await insertClosedExecutionWithoutFees(userId, wallet.id);
    exchangeChargedFees(0.25, 0.25);

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['fees', 'balance'], feesRateMs: NO_THROTTLE_MS });

    expect(summary?.fixed).toBe(1);
    expect(await readBalances(wallet.id)).toEqual({ currentBalance: 10000, totalWalletBalance: null });
  });

  it('reports the orphan alone, and no balance gap, when the stored balance matches the exchange', async () => {
    const { userId, wallet } = await createWallet('live futures');
    await insertOrphanedOpenExecution(userId, wallet.id);

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions', 'balance'] });

    expect(summary?.fixed).toBe(1);
    expect(summary?.errors).toEqual([]);
    expect(await readBalances(wallet.id)).toEqual({ currentBalance: 10000, totalWalletBalance: null });
  });

  it('reports the fee correction alone, and no balance gap, when the stored balance matches the exchange', async () => {
    const { userId, wallet } = await createWallet('live futures');
    await insertClosedExecutionWithoutFees(userId, wallet.id);
    exchangeChargedFees(2, 2.04);

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['fees', 'balance'], feesRateMs: NO_THROTTLE_MS });

    expect(summary?.fixed).toBe(1);
    expect(summary?.errors).toEqual([]);
    expect(await readBalances(wallet.id)).toEqual({ currentBalance: 10000, totalWalletBalance: null });
  });

  it('still reports a real gap between the stored balance and the exchange, and stores the exchange balance', async () => {
    const { wallet } = await createWallet('live futures', '9990');

    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions', 'fees', 'balance'] });

    expect(summary?.fixed).toBe(1);
    expect(await readBalances(wallet.id)).toEqual({ currentBalance: 10000, totalWalletBalance: 10000 });
  });

  describe('orphaned execution', () => {
    const STOP_FILL_PRICE = 49000;
    const STOP_FILL_FEE = 1.96;
    const STORED_ENTRY_FEE = 2;
    const LOSS_AT_THE_STOP = -100;

    const exchangeFilledTheStop = () =>
      exchange.getAllTradeFeesForPosition.mockResolvedValue({
        entryFee: STORED_ENTRY_FEE,
        exitFee: STOP_FILL_FEE,
        totalFees: STORED_ENTRY_FEE + STOP_FILL_FEE,
        entryPrice: ENTRY_PRICE,
        exitPrice: STOP_FILL_PRICE,
        realizedPnl: LOSS_AT_THE_STOP,
      });

    it('is closed at the price of its exchange fills, not at the mark price of the moment', async () => {
      const { userId, wallet } = await createWallet('live futures');
      const orphanId = await insertOrphanedOpenExecution(userId, wallet.id);
      exchangeFilledTheStop();

      const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const orphan = await readExecution(orphanId);
      expect(summary?.fixed).toBe(1);
      expect(orphan?.status).toBe('closed');
      expect(orphan?.exitSource).toBe('AUDIT');
      expect(orphan?.exitReason).toBe('AUDIT_SYNC');
      expect(parseFloat(orphan?.exitPrice ?? 'NaN')).toBe(STOP_FILL_PRICE);
      expect(parseFloat(orphan?.exitFee ?? 'NaN')).toBeCloseTo(STOP_FILL_FEE, 8);
      expect(parseFloat(orphan?.fees ?? 'NaN')).toBeCloseTo(STORED_ENTRY_FEE + STOP_FILL_FEE, 8);
      expect(parseFloat(orphan?.pnl ?? 'NaN')).toBeCloseTo(LOSS_AT_THE_STOP - STORED_ENTRY_FEE - STOP_FILL_FEE, 8);
    });

    it('carries the PnL of its earlier partial closes into the final PnL', async () => {
      const PARTIAL_CLOSE_PNL = 10;
      const { userId, wallet } = await createWallet('live futures');
      const orphanId = await insertOrphanedOpenExecution(userId, wallet.id, 'FUTURES', String(PARTIAL_CLOSE_PNL));
      exchangeFilledTheStop();

      await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const orphan = await readExecution(orphanId);
      expect(parseFloat(orphan?.pnl ?? 'NaN')).toBeCloseTo(
        LOSS_AT_THE_STOP - STORED_ENTRY_FEE - STOP_FILL_FEE + PARTIAL_CLOSE_PNL,
        8,
      );
    });

    it('is closed with no exit price and no PnL, marked SYNC_INCOMPLETE, when the exchange has no fill for it', async () => {
      const { userId, wallet } = await createWallet('live futures');
      const orphanId = await insertOrphanedOpenExecution(userId, wallet.id);

      const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const orphan = await readExecution(orphanId);
      expect(summary?.fixed).toBe(1);
      expect(orphan?.status).toBe('closed');
      expect(orphan?.exitSource).toBe('AUDIT');
      expect(orphan?.exitReason).toBe('SYNC_INCOMPLETE');
      expect(orphan?.exitPrice).toBeNull();
      expect(orphan?.pnl).toBeNull();
      expect(orphan?.pnlPercent).toBeNull();
      expect(parseFloat(orphan?.entryFee ?? 'NaN')).toBe(STORED_ENTRY_FEE);
    });

    it('is closed the same way when reading the exchange fills fails', async () => {
      exchange.getAllTradeFeesForPosition.mockRejectedValue(new Error('exchange unreachable'));
      const { userId, wallet } = await createWallet('live futures');
      const orphanId = await insertOrphanedOpenExecution(userId, wallet.id);

      const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const orphan = await readExecution(orphanId);
      expect(summary?.errors).toEqual([]);
      expect(orphan?.status).toBe('closed');
      expect(orphan?.exitReason).toBe('SYNC_INCOMPLETE');
      expect(orphan?.exitPrice).toBeNull();
      expect(orphan?.pnl).toBeNull();
    });
  });

  describe('wallets the audit never touches', () => {
    it.each<WalletKind>(['paper futures', 'live spot', 'Interactive Brokers'])(
      'skips a %s wallet: no exchange client, no execution closed, balance as stored',
      async (kind) => {
        const { userId, wallet } = await createWallet(kind);
        const marketType = wallet.marketType === 'SPOT' ? 'SPOT' : 'FUTURES';
        const openId = await insertOrphanedOpenExecution(userId, wallet.id, marketType);
        const closedId = await insertClosedExecutionWithoutFees(userId, wallet.id, marketType);
        exchangeChargedFees(2, 2.04);

        const targeted = await runStartupAudit({ walletId: wallet.id, feesRateMs: NO_THROTTLE_MS });
        const everyWallet = await runStartupAudit({ feesRateMs: NO_THROTTLE_MS });

        expect(targeted).toEqual([]);
        expect(everyWallet).toEqual([]);
        expect(exchange.openBinanceFuturesClient).not.toHaveBeenCalled();
        expect((await readExecution(openId))?.status).toBe('open');
        expect(parseFloat((await readExecution(closedId))?.pnl ?? 'NaN')).toBe(REALIZED_PNL);
        expect(await readBalances(wallet.id)).toEqual({ currentBalance: 10000, totalWalletBalance: null });
      },
    );
  });
});
