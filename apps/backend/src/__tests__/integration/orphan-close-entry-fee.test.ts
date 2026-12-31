import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution, Wallet } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY_OF_EACH_FILL = '0.01';
const QUANTITY_AFTER_THE_ADD = '0.02';
const ENTRY_PRICE = '100';
const EXIT_PRICE = '110';
const LEVERAGE = 1;
const FIRST_ENTRY_ORDER_ID = '912345670001';
const ADD_ORDER_ID = '912345670002';
const FIRST_ENTRY_FEE = 0.04;
const FEE_OF_THE_ADD = 0.03;
const EXIT_FEE = 0.05;
const GROSS_PROFIT = 0.2;
const FEE_DECIMALS = 8;

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

import { auditPositions } from '../../services/audit/audit-positions';
import { positionSyncService } from '../../services/position-sync/position-sync';

const closeAsOrphanThroughTheAudit = (wallet: Wallet, execution: TradeExecution): Promise<void> =>
  auditPositions({
    wallet,
    dryRun: false,
    summary: { walletId: wallet.id, fixed: 0, warnings: [], errors: [], durationMs: 0 },
    client: api.apiClient,
    readStartedAt: Date.now(),
    dbOpenExecutions: [execution],
    dbPendingExecutions: [],
    exchangePositionsBySymbol: new Map(),
    positions: [],
    openOrderIds: new Set(),
    openAlgoOrderIds: new Set(),
    openOrders: [],
    openAlgoOrders: [],
    linkedAlgoIds: new Set(),
    reducedPositions: [],
    accountInfo: { totalWalletBalance: '0', availableBalance: '0' },
  });

const closeAsOrphanThroughThePositionSync = async (wallet: Wallet): Promise<void> => {
  await positionSyncService.syncWallet(wallet);
};

describe('entry fee of an execution with an add, closed because the exchange holds no position for it', () => {
  const openExecutionWithAnAdd = async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: FIRST_ENTRY_ORDER_ID, symbol: SYMBOL, side: 'BUY', price: ENTRY_PRICE, origQty: QUANTITY_OF_EACH_FILL, executedQty: QUANTITY_OF_EACH_FILL });
    const created = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY_AFTER_THE_ADD, leverage: LEVERAGE });
    const [execution] = await getTestDatabase()
      .update(tradeExecutions)
      .set({ entryOrderId: FIRST_ENTRY_ORDER_ID, entryFee: String(FIRST_ENTRY_FEE + FEE_OF_THE_ADD) })
      .where(eq(tradeExecutions.id, created.id))
      .returning();
    if (!execution) throw new Error(`Execution ${created.id} not found`);
    api.recordEntryTrade({ orderId: FIRST_ENTRY_ORDER_ID, side: 'BUY', price: ENTRY_PRICE, quantity: QUANTITY_OF_EACH_FILL, commission: String(FIRST_ENTRY_FEE) });
    api.recordEntryTrade({ orderId: ADD_ORDER_ID, side: 'BUY', price: ENTRY_PRICE, quantity: QUANTITY_OF_EACH_FILL, commission: String(FEE_OF_THE_ADD) });
    api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: QUANTITY_AFTER_THE_ADD, realizedPnl: String(GROSS_PROFIT), commission: String(EXIT_FEE) });
    return { wallet, execution };
  };

  const expectTheFeeOfTheAddKept = async (executionId: string): Promise<void> => {
    const [closed] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
    const feesWithTheAdd = FIRST_ENTRY_FEE + FEE_OF_THE_ADD + EXIT_FEE;
    expect(closed?.status).toBe('closed');
    expect(parseFloat(closed?.exitPrice ?? '0')).toBe(parseFloat(EXIT_PRICE));
    expect(parseFloat(closed?.entryFee ?? '0')).toBeCloseTo(FIRST_ENTRY_FEE + FEE_OF_THE_ADD, FEE_DECIMALS);
    expect(parseFloat(closed?.fees ?? '0')).toBeCloseTo(feesWithTheAdd, FEE_DECIMALS);
    expect(parseFloat(closed?.pnl ?? '0')).toBeCloseTo(GROSS_PROFIT - feesWithTheAdd, FEE_DECIMALS);
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
  });

  it('keeps the fee of the add in the entry fee, the fees and the PnL when the position sync closes it', async () => {
    const { wallet, execution } = await openExecutionWithAnAdd();

    await closeAsOrphanThroughThePositionSync(wallet);

    await expectTheFeeOfTheAddKept(execution.id);
  });

  it('keeps the fee of the add in the entry fee, the fees and the PnL when the startup audit closes it', async () => {
    const { wallet, execution } = await openExecutionWithAnAdd();

    await closeAsOrphanThroughTheAudit(wallet, execution);

    await expectTheFeeOfTheAddKept(execution.id);
  });
});
