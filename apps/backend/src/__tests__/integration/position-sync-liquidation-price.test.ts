import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => ({ getPositions: vi.fn() }));

const rendererSocket = vi.hoisted(() => ({
  emitPositionUpdate: vi.fn(),
  emitWalletUpdate: vi.fn(),
  emitRiskAlert: vi.fn(),
  emitOrderUpdate: vi.fn(),
  emitPositionClosed: vi.fn(),
}));

vi.mock('../../services/binance/binance-futures-client', async () => {
  const actual = await vi.importActual<typeof import('../../services/binance/binance-futures-client')>(
    '../../services/binance/binance-futures-client',
  );
  return {
    ...actual,
    createBinanceFuturesClient: vi.fn(() => ({})),
    getPositions: exchange.getPositions,
  };
});

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

vi.mock('../../services/auto-trading/auto-trading', () => ({ autoTradingService: {} }));

const { PositionSyncService } = await import('../../services/position-sync/position-sync');
const { refreshStoredLiquidationPrice } = await import('../../services/position-sync/entry-correction');

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '50000';
const POSITION_QUANTITY = '0.1';
const LEVERAGE = 10;
const OPENED_AT = new Date('2026-01-15T12:00:00.000Z');
const LAST_TOUCHED_AT = new Date('2026-01-15T12:30:00.000Z');

const exchangePosition = (liquidationPrice: string, positionAmt = POSITION_QUANTITY) => ({
  symbol: SYMBOL,
  positionSide: 'BOTH',
  positionAmt,
  entryPrice: ENTRY_PRICE,
  markPrice: '50500',
  unrealizedPnl: '50',
  liquidationPrice,
  leverage: LEVERAGE,
  marginType: 'CROSSED',
  isolatedMargin: '0',
  notional: '5050',
  isolatedWallet: '0',
  updateTime: OPENED_AT.getTime(),
});

const createLiveWalletWithOpenLong = async (storedLiquidationPrice: string | null) => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'live-key',
    apiSecret: 'live-secret',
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
    liquidationPrice: storedLiquidationPrice,
    status: 'open',
    marketType: 'FUTURES',
    leverage: LEVERAGE,
    openedAt: OPENED_AT,
    updatedAt: LAST_TOUCHED_AT,
  });
  return { wallet, executionId };
};

const readExecution = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!row) throw new Error(`Execution ${executionId} not found`);
  return row;
};

const storedLiquidationPriceOf = async (executionId: string): Promise<number | null> => {
  const { liquidationPrice } = await readExecution(executionId);
  return liquidationPrice === null ? null : parseFloat(liquidationPrice);
};

const syncAgainstExchange = async (wallet: Wallet, liquidationPrice: string, positionAmt?: string) => {
  exchange.getPositions.mockResolvedValue([exchangePosition(liquidationPrice, positionAmt)]);
  return new PositionSyncService().syncWallet(wallet);
};

describe('stored liquidation price of an open position', () => {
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
  });

  describe('position sync with unchanged size, entry price and leverage', () => {
    it.each([
      ['a stale value', '45000', '44000', 44000],
      ['a stored zero', '0', '44000', 44000],
      ['a value the exchange no longer reports', '45000', '0', 0],
      ['nothing', null, '44000', 44000],
    ])('replaces %s with the value the exchange reports and tells the renderer', async (_case, stored, reported, expected) => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong(stored);

      await syncAgainstExchange(wallet, reported);

      expect(await storedLiquidationPriceOf(executionId)).toBe(expected);
      expect(rendererSocket.emitPositionUpdate).toHaveBeenCalledTimes(1);
      const [roomWalletId, payload] = rendererSocket.emitPositionUpdate.mock.calls[0] as [
        string,
        { id: string; liquidationPrice: string },
      ];
      expect(roomWalletId).toBe(wallet.id);
      expect(payload.id).toBe(executionId);
      expect(parseFloat(payload.liquidationPrice)).toBe(expected);
    });

    it.each([
      ['the same value in another text form', '44000.5', '44000.50'],
      ['a difference smaller than the column can store', '44000.5', '44000.500000001'],
      ['a value that is not a number', '44000.5', ''],
    ])('leaves the row untouched and stays silent when the exchange reports %s', async (_case, stored, reported) => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong(stored);

      const result = await syncAgainstExchange(wallet, reported);

      const row = await readExecution(executionId);
      expect(result.errors).toEqual([]);
      expect(parseFloat(row.liquidationPrice ?? 'NaN')).toBe(parseFloat(stored));
      expect(row.updatedAt.getTime()).toBe(LAST_TOUCHED_AT.getTime());
      expect(rendererSocket.emitPositionUpdate).not.toHaveBeenCalled();
    });

    it('does not list a liquidation price refresh among the positions it corrected', async () => {
      const { wallet } = await createLiveWalletWithOpenLong('45000');

      const result = await syncAgainstExchange(wallet, '44000');

      expect(result.changes.updatedPositions).toEqual([]);
    });
  });

  describe('position sync that also finds a changed size', () => {
    it('stores the new size and the liquidation price the exchange reports', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong('45000');

      const result = await syncAgainstExchange(wallet, '46000', '0.2');

      const row = await readExecution(executionId);
      expect(parseFloat(row.quantity)).toBe(0.2);
      expect(parseFloat(row.liquidationPrice ?? 'NaN')).toBe(46000);
      expect(result.changes.updatedPositions).toEqual([executionId]);
    });
  });

  describe('refresh of a row that changed after it was read', () => {
    it('does not overwrite a liquidation price written after the read', async () => {
      const { executionId } = await createLiveWalletWithOpenLong('45000');
      const rowAsRead = await readExecution(executionId);
      await getTestDatabase().update(tradeExecutions).set({ liquidationPrice: '43000' }).where(eq(tradeExecutions.id, executionId));

      const refreshed = await refreshStoredLiquidationPrice(rowAsRead, '44000');

      expect(refreshed).toBeNull();
      expect(await storedLiquidationPriceOf(executionId)).toBe(43000);
      expect(rendererSocket.emitPositionUpdate).not.toHaveBeenCalled();
    });

    it('does not write on an execution closed after the read', async () => {
      const { executionId } = await createLiveWalletWithOpenLong('45000');
      const rowAsRead = await readExecution(executionId);
      await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, executionId));

      const refreshed = await refreshStoredLiquidationPrice(rowAsRead, '44000');

      expect(refreshed).toBeNull();
      expect(await storedLiquidationPriceOf(executionId)).toBe(45000);
      expect(rendererSocket.emitPositionUpdate).not.toHaveBeenCalled();
    });

    it('writes on the row it read, returns the stored row and sends it to the renderer', async () => {
      const { wallet, executionId } = await createLiveWalletWithOpenLong(null);
      const rowAsRead = await readExecution(executionId);

      const refreshed = await refreshStoredLiquidationPrice(rowAsRead, '44000');

      expect(refreshed?.id).toBe(executionId);
      expect(parseFloat(refreshed?.liquidationPrice ?? 'NaN')).toBe(44000);
      expect(await storedLiquidationPriceOf(executionId)).toBe(44000);
      expect(rendererSocket.emitPositionUpdate.mock.calls).toEqual([[wallet.id, refreshed]]);
    });
  });
});
