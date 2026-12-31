import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, wallets, type Wallet } from '../../db/schema';
import type { FuturesAccountUpdate, FuturesOrderUpdate, UserStreamContext } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => ({
  getPosition: vi.fn(),
  getPositions: vi.fn(),
  getAllTradeFeesForPosition: vi.fn(),
  getAccountInfo: vi.fn(),
  getLastClosingTrade: vi.fn(),
}));

const rendererSocket = vi.hoisted(() => ({
  emitWalletUpdate: vi.fn(),
  emitPositionUpdate: vi.fn(),
  emitOrderUpdate: vi.fn(),
  emitPositionClosed: vi.fn(),
  emitTradeNotification: vi.fn(),
  emitNotification: vi.fn(),
  emitRiskAlert: vi.fn(),
}));

vi.mock('../../services/binance/binance-futures-client', async () => {
  const actual = await vi.importActual<typeof import('../../services/binance/binance-futures-client')>(
    '../../services/binance/binance-futures-client',
  );
  return {
    ...actual,
    createBinanceFuturesClient: vi.fn(() => ({})),
    getPosition: exchange.getPosition,
    getPositions: exchange.getPositions,
    getAllTradeFeesForPosition: exchange.getAllTradeFeesForPosition,
    getAccountInfo: exchange.getAccountInfo,
    getLastClosingTrade: exchange.getLastClosingTrade,
    getOrderEntryFee: vi.fn().mockResolvedValue(null),
    closePosition: vi.fn(),
    cancelFuturesAlgoOrder: vi.fn().mockResolvedValue(undefined),
    cancelFuturesOrder: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../../services/protection/protection-orders', async () => {
  const actual = await vi.importActual<typeof import('../../services/protection/protection-orders')>(
    '../../services/protection/protection-orders',
  );
  return { ...actual, cancelAllProtectionOrders: vi.fn().mockResolvedValue(undefined) };
});

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

vi.mock('../../services/binance/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: vi.fn().mockResolvedValue({ inserted: 0, linked: 0 }),
}));

vi.mock('../../services/auto-trading/auto-trading', () => ({ autoTradingService: {} }));

const { handleAccountUpdate } = await import('../../services/user-stream/handle-account-events');
const { handleOrderUpdate } = await import('../../services/user-stream/handle-order-update');
const { PositionSyncService } = await import('../../services/position-sync/position-sync');
const { closeResidualPosition, verifyAlgoFillProcessed } = await import('../../services/user-stream/position-lifecycle');

const SYMBOL = 'BTCUSDT';
const TAKE_PROFIT_ORDER_ID = 987654321;
const EVENT_TIME = Date.UTC(2026, 0, 15, 12, 0, 0);
const ENTRY_PRICE = '50000';
const EXIT_PRICE = '51000';
const POSITION_QUANTITY = '0.1';
const HALF_POSITION_QUANTITY = '0.05';
const ENTRY_FEE = '2';
const FULL_EXIT_FEE = '2.04';
const PARTIAL_EXIT_FEE = '1.02';
const BALANCE_BEFORE_CLOSE = '9998';
const EXCHANGE_BALANCE_AFTER_FULL_CLOSE = '10095.96';
const EXCHANGE_BALANCE_AFTER_PARTIAL_CLOSE = '10046.98';

const accountUpdate = (exchangeWalletBalance: string, reason = 'ORDER'): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  a: {
    m: reason,
    B: [{ a: 'USDT', wb: exchangeWalletBalance, cw: exchangeWalletBalance, bc: '0' }],
    P: [],
  },
});

const takeProfitFill = (filledQuantity: string, commission: string): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'take-profit',
    S: 'SELL',
    o: 'LIMIT',
    f: 'GTC',
    q: filledQuantity,
    p: EXIT_PRICE,
    ap: EXIT_PRICE,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: TAKE_PROFIT_ORDER_ID,
    l: filledQuantity,
    z: filledQuantity,
    L: EXIT_PRICE,
    n: commission,
    N: 'USDT',
    T: EVENT_TIME,
    t: 1,
    rp: '100',
    ps: 'BOTH',
  },
});

const toNumberOrNull = (value: string | null | undefined): number | null =>
  value === null || value === undefined ? null : parseFloat(value);

const readBalances = async (
  walletId: string,
): Promise<{ currentBalance: number | null; totalWalletBalance: number | null }> => {
  const [row] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
  return {
    currentBalance: toNumberOrNull(row?.currentBalance),
    totalWalletBalance: toNumberOrNull(row?.totalWalletBalance),
  };
};

const createLiveWalletWithOpenLong = async (): Promise<{ wallet: Wallet; executionId: string }> => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'live-key',
    apiSecret: 'live-secret',
    initialBalance: '10000',
    currentBalance: BALANCE_BEFORE_CLOSE,
  });

  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: POSITION_QUANTITY,
    entryFee: ENTRY_FEE,
    status: 'open',
    marketType: 'FUTURES',
    takeProfitOrderId: String(TAKE_PROFIT_ORDER_ID),
    leverage: 10,
    openedAt: new Date(EVENT_TIME),
  });

  return { wallet, executionId };
};

const createUserStreamContext = (wallet: Wallet): UserStreamContext => ({
  connections: new Map([[wallet.id, { wsClient: {} as never, apiClient: {} as never }]]),
  getCachedWallet: vi.fn().mockResolvedValue(wallet),
  invalidateWalletCache: vi.fn(),
  withPyramidLock: vi.fn(),
  mergeIntoExistingPosition: vi.fn(),
  syncPositionFromExchange: vi.fn(),
  scheduleDebouncedSlTpUpdate: vi.fn(),
  cancelPendingEntryOrders: vi.fn().mockResolvedValue(undefined),
  closeResidualPosition: vi.fn().mockResolvedValue(undefined),
  verifyAlgoFillProcessed: vi.fn(),
  recentAlgoEntrySymbols: new Map(),
});

describe('live futures wallet balance after a position closes', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.getPosition.mockResolvedValue(null);
    exchange.getPositions.mockResolvedValue([]);
    exchange.getAllTradeFeesForPosition.mockResolvedValue(null);
    exchange.getAccountInfo.mockResolvedValue({ totalWalletBalance: EXCHANGE_BALANCE_AFTER_FULL_CLOSE });
  });

  describe('full close reported by the user stream', () => {
    it('equals the exchange balance when the account update is handled before the exit fill', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_FULL_CLOSE));
      await handleOrderUpdate(ctx, wallet.id, takeProfitFill(POSITION_QUANTITY, FULL_EXIT_FEE));

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });

    it('equals the exchange balance when the exit fill is handled before the account update', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await handleOrderUpdate(ctx, wallet.id, takeProfitFill(POSITION_QUANTITY, FULL_EXIT_FEE));
      await handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_FULL_CLOSE));

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });

    it('equals the exchange balance when both events are handled concurrently', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await Promise.all([
        handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_FULL_CLOSE)),
        handleOrderUpdate(ctx, wallet.id, takeProfitFill(POSITION_QUANTITY, FULL_EXIT_FEE)),
      ]);

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });
  });

  describe('partial close reported by the user stream', () => {
    beforeEach(() => {
      exchange.getPosition.mockResolvedValue({ positionAmt: HALF_POSITION_QUANTITY, entryPrice: ENTRY_PRICE });
    });

    it('equals the exchange balance when the account update is handled before the partial fill', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_PARTIAL_CLOSE));
      await handleOrderUpdate(ctx, wallet.id, takeProfitFill(HALF_POSITION_QUANTITY, PARTIAL_EXIT_FEE));

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('open');
      expect(parseFloat(execution?.quantity ?? 'NaN')).toBe(parseFloat(HALF_POSITION_QUANTITY));
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_PARTIAL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_PARTIAL_CLOSE),
      });
    });

    it('equals the exchange balance when the partial fill is handled before the account update', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await handleOrderUpdate(ctx, wallet.id, takeProfitFill(HALF_POSITION_QUANTITY, PARTIAL_EXIT_FEE));
      await handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_PARTIAL_CLOSE));

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('open');
      expect(parseFloat(execution?.quantity ?? 'NaN')).toBe(parseFloat(HALF_POSITION_QUANTITY));
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_PARTIAL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_PARTIAL_CLOSE),
      });
    });
  });

  describe('close detected by position sync', () => {
    beforeEach(() => {
      exchange.getAllTradeFeesForPosition.mockResolvedValue({
        entryFee: parseFloat(ENTRY_FEE),
        exitFee: parseFloat(FULL_EXIT_FEE),
        totalFees: parseFloat(ENTRY_FEE) + parseFloat(FULL_EXIT_FEE),
        entryPrice: parseFloat(ENTRY_PRICE),
        exitPrice: parseFloat(EXIT_PRICE),
        realizedPnl: 100,
      });
    });

    it('equals the exchange balance when the account update of the close was already applied', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);
      await handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_FULL_CLOSE));

      const result = await new PositionSyncService().syncWallet(wallet);

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(result.changes.orphanedPositions).toEqual([executionId]);
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });

    it('equals the exchange balance when the account update of the close never arrived', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();

      const result = await new PositionSyncService().syncWallet(wallet);

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(result.changes.orphanedPositions).toEqual([executionId]);
      expect(result.changes.balanceUpdated).toBe(true);
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
      expect(rendererSocket.emitWalletUpdate.mock.calls).toEqual([
        [
          wallet.id,
          {
            walletId: wallet.id,
            currentBalance: EXCHANGE_BALANCE_AFTER_FULL_CLOSE,
            totalWalletBalance: EXCHANGE_BALANCE_AFTER_FULL_CLOSE,
          },
        ],
      ]);
    });

    it('leaves the stored balance untouched when the exchange balance cannot be read', async () => {
      exchange.getAccountInfo.mockRejectedValue(new Error('exchange unreachable'));
      const { wallet, executionId } = await createLiveWalletWithOpenLong();

      const result = await new PositionSyncService().syncWallet(wallet);

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('closed');
      expect(result.changes.balanceUpdated).toBe(false);
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(BALANCE_BEFORE_CLOSE),
        totalWalletBalance: null,
      });
      expect(rendererSocket.emitWalletUpdate).not.toHaveBeenCalled();
    });
  });

  describe('close recovered from the exchange trade history after the fill event was missed', () => {
    beforeEach(() => {
      exchange.getLastClosingTrade.mockResolvedValue({
        price: parseFloat(EXIT_PRICE),
        realizedPnl: 100,
        commission: parseFloat(FULL_EXIT_FEE),
      });
    });

    it('equals the exchange balance when the account update of the close was already applied', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);
      await handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_FULL_CLOSE));

      await verifyAlgoFillProcessed(ctx, { walletId: wallet.id, executionId, symbol: SYMBOL, side: 'LONG', openedAt: EVENT_TIME, exitReason: 'TAKE_PROFIT' });

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });

    it('equals the exchange balance when the account update of the close never arrived', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await verifyAlgoFillProcessed(ctx, { walletId: wallet.id, executionId, symbol: SYMBOL, side: 'LONG', openedAt: EVENT_TIME, exitReason: 'TAKE_PROFIT' });

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });

    it('leaves the stored balance untouched when the exchange balance cannot be read', async () => {
      exchange.getAccountInfo.mockRejectedValue(new Error('exchange unreachable'));
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await verifyAlgoFillProcessed(ctx, { walletId: wallet.id, executionId, symbol: SYMBOL, side: 'LONG', openedAt: EVENT_TIME, exitReason: 'TAKE_PROFIT' });

      const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(execution?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(BALANCE_BEFORE_CLOSE),
        totalWalletBalance: null,
      });
    });
  });

  describe('sibling executions closed after the exchange position went flat', () => {
    beforeEach(() => {
      exchange.getAllTradeFeesForPosition.mockResolvedValue({
        entryFee: parseFloat(ENTRY_FEE),
        exitFee: parseFloat(FULL_EXIT_FEE),
        totalFees: parseFloat(ENTRY_FEE) + parseFloat(FULL_EXIT_FEE),
        entryPrice: parseFloat(ENTRY_PRICE),
        exitPrice: parseFloat(EXIT_PRICE),
        realizedPnl: 100,
      });
    });

    it('equals the exchange balance instead of adding the PnL of each sibling', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);
      await handleAccountUpdate(ctx, wallet.id, accountUpdate(EXCHANGE_BALANCE_AFTER_FULL_CLOSE));

      await closeResidualPosition(ctx, wallet.id, SYMBOL, generateEntityId());

      const [sibling] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(sibling?.status).toBe('closed');
      expect(parseFloat(sibling?.pnl ?? '0')).not.toBe(0);
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });

    it('equals the exchange balance when the account update of the close never arrived', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await closeResidualPosition(ctx, wallet.id, SYMBOL, generateEntityId());

      const [sibling] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(sibling?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
        totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_FULL_CLOSE),
      });
    });

    it('leaves the stored balance untouched when the exchange balance cannot be read', async () => {
      exchange.getAccountInfo.mockRejectedValue(new Error('exchange unreachable'));
      const { wallet, executionId } = await createLiveWalletWithOpenLong();
      const ctx = createUserStreamContext(wallet);

      await closeResidualPosition(ctx, wallet.id, SYMBOL, generateEntityId());

      const [sibling] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
      expect(sibling?.status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: parseFloat(BALANCE_BEFORE_CLOSE),
        totalWalletBalance: null,
      });
    });
  });
});

describe('live futures wallet balance after a transfer', () => {
  const EXCHANGE_BALANCE_AFTER_DEPOSIT = '10498';
  const EXCHANGE_BALANCE_AFTER_WITHDRAWAL = '9498';

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
  });

  it.each([
    ['DEPOSIT', EXCHANGE_BALANCE_AFTER_DEPOSIT],
    ['WITHDRAW', EXCHANGE_BALANCE_AFTER_WITHDRAWAL],
  ])('stores the exchange balance in both columns when the user stream reports a %s', async (reason, exchangeBalance) => {
    const { wallet } = await createLiveWalletWithOpenLong();
    const ctx = createUserStreamContext(wallet);

    await handleAccountUpdate(ctx, wallet.id, accountUpdate(exchangeBalance, reason));

    expect(await readBalances(wallet.id)).toEqual({
      currentBalance: parseFloat(exchangeBalance),
      totalWalletBalance: parseFloat(exchangeBalance),
    });
  });
});
