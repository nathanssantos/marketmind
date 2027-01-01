import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type NewTradeExecution, type Wallet } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => ({
  getPositions: vi.fn(),
  getAllTradeFeesForPosition: vi.fn(),
}));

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
    getAllTradeFeesForPosition: exchange.getAllTradeFeesForPosition,
  };
});

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

vi.mock('../../services/auto-trading/auto-trading', () => ({ autoTradingService: {} }));

const { PositionSyncService } = await import('../../services/position-sync/position-sync');

const TRACKED_SYMBOL = 'BTCUSDT';
const ORPHANED_SYMBOL = 'ETHUSDT';
const OPENED_AT = new Date('2026-01-15T12:00:00.000Z');
const LAST_TOUCHED_AT = new Date('2026-01-15T12:30:00.000Z');

const AT_THE_SNAPSHOT = { quantity: '0.1', entryPrice: '50000', leverage: 10, liquidationPrice: '45000' };
const ON_THE_EXCHANGE_AT_THE_SNAPSHOT = { positionAmt: '0.15', entryPrice: '50200', leverage: 10, liquidationPrice: '44000' };

const createDeferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

const insertOpenExecution = async (userId: string, walletId: string, values: Partial<NewTradeExecution>) => {
  const id = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id,
    userId,
    walletId,
    symbol: TRACKED_SYMBOL,
    side: 'LONG',
    entryPrice: AT_THE_SNAPSHOT.entryPrice,
    quantity: AT_THE_SNAPSHOT.quantity,
    status: 'open',
    marketType: 'FUTURES',
    leverage: AT_THE_SNAPSHOT.leverage,
    openedAt: OPENED_AT,
    updatedAt: LAST_TOUCHED_AT,
    ...values,
  });
  return id;
};

const createWalletWithAnOrphanAndATrackedPosition = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'live-key',
    apiSecret: 'live-secret',
  });
  const orphanId = await insertOpenExecution(user.id, wallet.id, { symbol: ORPHANED_SYMBOL });
  const trackedId = await insertOpenExecution(user.id, wallet.id, { liquidationPrice: AT_THE_SNAPSHOT.liquidationPrice });
  return { wallet, orphanId, trackedId };
};

const readExecution = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!row) throw new Error(`Execution ${executionId} not found`);
  return row;
};

const readOpenExecutionCount = async (walletId: string) =>
  (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId))).filter(
    (row) => row.status === 'open',
  ).length;

const storedPosition = async (executionId: string) => {
  const row = await readExecution(executionId);
  return {
    status: row.status,
    quantity: parseFloat(row.quantity),
    entryPrice: parseFloat(row.entryPrice),
    leverage: row.leverage,
    liquidationPrice: row.liquidationPrice === null ? null : parseFloat(row.liquidationPrice),
    stopLoss: row.stopLoss === null ? null : parseFloat(row.stopLoss),
  };
};

const asStored = (change: Partial<NewTradeExecution>) => ({
  ...(change.status === undefined ? {} : { status: change.status }),
  ...(typeof change.quantity === 'string' ? { quantity: parseFloat(change.quantity) } : {}),
  ...(typeof change.entryPrice === 'string' ? { entryPrice: parseFloat(change.entryPrice) } : {}),
  ...(change.leverage === undefined ? {} : { leverage: change.leverage }),
  ...(typeof change.liquidationPrice === 'string' ? { liquidationPrice: parseFloat(change.liquidationPrice) } : {}),
});

const syncWhileTheRowChangesAfterTheSnapshot = async (
  wallet: Wallet,
  trackedId: string,
  changeAfterTheSnapshot: Partial<NewTradeExecution>,
) => {
  const snapshotTaken = createDeferred();
  const rowHasChanged = createDeferred();
  exchange.getAllTradeFeesForPosition.mockImplementation(async () => {
    snapshotTaken.resolve();
    await rowHasChanged.promise;
    return null;
  });

  const syncing = new PositionSyncService().syncWallet(wallet);
  await snapshotTaken.promise;
  const trackedRowBeforeItsTurn = await readExecution(trackedId);
  if (trackedRowBeforeItsTurn.updatedAt.getTime() !== LAST_TOUCHED_AT.getTime()) {
    throw new Error('The tracked position was written before the orphan held the sync open');
  }
  await getTestDatabase().update(tradeExecutions).set(changeAfterTheSnapshot).where(eq(tradeExecutions.id, trackedId));
  rowHasChanged.resolve();
  return syncing;
};

describe('position sync whose snapshot is older than the execution row', () => {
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
    exchange.getAllTradeFeesForPosition.mockResolvedValue(null);
    exchange.getPositions.mockResolvedValue([
      {
        symbol: TRACKED_SYMBOL,
        positionSide: 'BOTH',
        markPrice: '50500',
        unrealizedPnl: '50',
        marginType: 'CROSSED',
        isolatedMargin: '0',
        notional: '7575',
        isolatedWallet: '0',
        updateTime: OPENED_AT.getTime(),
        ...ON_THE_EXCHANGE_AT_THE_SNAPSHOT,
      },
    ]);
  });

  it('keeps the size, entry price and liquidation price a fill wrote after the snapshot', async () => {
    const { wallet, trackedId } = await createWalletWithAnOrphanAndATrackedPosition();
    const writtenByTheFill = { quantity: '0.3', entryPrice: '50700', liquidationPrice: '46000' };

    const result = await syncWhileTheRowChangesAfterTheSnapshot(wallet, trackedId, writtenByTheFill);

    expect(await storedPosition(trackedId)).toEqual({
      status: 'open',
      quantity: 0.3,
      entryPrice: 50700,
      leverage: 10,
      liquidationPrice: 46000,
      stopLoss: null,
    });
    expect(result.changes.updatedPositions).toEqual([]);
    expect(result.detailedUpdated).toEqual([]);
    expect(rendererSocket.emitPositionUpdate).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<NewTradeExecution>]>([
    ['size', { quantity: '0.3' }],
    ['entry price', { entryPrice: '50700' }],
    ['leverage', { leverage: 20 }],
    ['liquidation price', { liquidationPrice: '46000' }],
    ['status', { status: 'closed' }],
  ])('writes nothing and emits nothing when only the %s changed after the snapshot', async (_column, changeAfterTheSnapshot) => {
    const { wallet, trackedId } = await createWalletWithAnOrphanAndATrackedPosition();
    const expectedRow = { ...(await storedPosition(trackedId)), ...asStored(changeAfterTheSnapshot) };

    const result = await syncWhileTheRowChangesAfterTheSnapshot(wallet, trackedId, changeAfterTheSnapshot);

    expect(await storedPosition(trackedId)).toEqual(expectedRow);
    expect(result.changes.updatedPositions).toEqual([]);
    expect(rendererSocket.emitPositionUpdate).not.toHaveBeenCalled();
  });

  it('does not take the position for an unknown one when its write is refused', async () => {
    const { wallet, trackedId } = await createWalletWithAnOrphanAndATrackedPosition();

    const result = await syncWhileTheRowChangesAfterTheSnapshot(wallet, trackedId, { quantity: '0.3' });

    expect(result.changes.unknownPositions).toEqual([]);
    expect(await readOpenExecutionCount(wallet.id)).toBe(1);
  });

  it('still writes when a column the correction does not own changed after the snapshot', async () => {
    const { wallet, trackedId } = await createWalletWithAnOrphanAndATrackedPosition();

    const result = await syncWhileTheRowChangesAfterTheSnapshot(wallet, trackedId, { stopLoss: '48000' });

    expect(await storedPosition(trackedId)).toEqual({
      status: 'open',
      quantity: 0.15,
      entryPrice: 50200,
      leverage: 10,
      liquidationPrice: 44000,
      stopLoss: 48000,
    });
    expect(result.changes.updatedPositions).toEqual([trackedId]);
    expect(rendererSocket.emitPositionUpdate).toHaveBeenCalledTimes(1);
    const [, payload] = rendererSocket.emitPositionUpdate.mock.calls[0] as [string, { id: string; quantity: string; stopLoss: string }];
    expect(payload.id).toBe(trackedId);
    expect(parseFloat(payload.quantity)).toBe(0.15);
    expect(parseFloat(payload.stopLoss)).toBe(48000);
  });

  it('corrects the row on the next cycle, from a fresh read', async () => {
    const { wallet, trackedId } = await createWalletWithAnOrphanAndATrackedPosition();
    await syncWhileTheRowChangesAfterTheSnapshot(wallet, trackedId, { quantity: '0.3' });
    exchange.getAllTradeFeesForPosition.mockResolvedValue(null);
    rendererSocket.emitPositionUpdate.mockClear();

    const nextCycle = await new PositionSyncService().syncWallet(wallet);

    expect((await storedPosition(trackedId)).quantity).toBe(0.15);
    expect(nextCycle.changes.updatedPositions).toEqual([trackedId]);
    expect(rendererSocket.emitPositionUpdate).toHaveBeenCalledTimes(1);
  });
});
