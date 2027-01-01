import type { WebsocketClient } from 'binance';
import { calculateTotalFees } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const LEVERAGE = 1;
const FIRST_ENTRY_FEE = 0.04;
const FEE_OF_THE_ADD = 0.03;
const FEE_PRECISION_DIGITS = 8;

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';

const readExecution = async (executionId: string): Promise<TradeExecution> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored;
};

describe('fees of an entry closed because the exchange position is already flat', () => {
  let stream: BinanceFuturesUserStreamService;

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
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(() => {
    stream.stop();
  });

  it('books the stored entry fee, with the fee of an add, in the fees and the PnL it writes', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const entry = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, leverage: LEVERAGE });
    const storedEntryFee = FIRST_ENTRY_FEE + FEE_OF_THE_ADD;
    await getTestDatabase().update(tradeExecutions).set({ entryFee: storedEntryFee.toString() }).where(eq(tradeExecutions.id, entry.id));
    const positionValue = parseFloat(ENTRY_PRICE) * parseFloat(QUANTITY);
    const estimatedExitFee = calculateTotalFees(positionValue, positionValue, { marketType: 'FUTURES' }).exitFee;

    await stream.closeResidualPosition(wallet.id, SYMBOL, entry.id);

    const closed = await readExecution(entry.id);
    expect(closed.status).toBe('closed');
    expect(parseFloat(closed.entryFee ?? '0')).toBeCloseTo(storedEntryFee, FEE_PRECISION_DIGITS);
    expect(parseFloat(closed.exitFee ?? '0')).toBeCloseTo(estimatedExitFee, FEE_PRECISION_DIGITS);
    expect(parseFloat(closed.fees ?? '0')).toBeCloseTo(storedEntryFee + estimatedExitFee, FEE_PRECISION_DIGITS);
    expect(parseFloat(closed.pnl ?? '0')).toBeCloseTo(-(storedEntryFee + estimatedExitFee), FEE_PRECISION_DIGITS);
  });

  it('keeps the estimate for both sides when the entry has no stored entry fee', async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const entry = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, leverage: LEVERAGE });
    const positionValue = parseFloat(ENTRY_PRICE) * parseFloat(QUANTITY);
    const estimatedFees = calculateTotalFees(positionValue, positionValue, { marketType: 'FUTURES' }).totalFees;

    await stream.closeResidualPosition(wallet.id, SYMBOL, entry.id);

    const closed = await readExecution(entry.id);
    expect(closed.status).toBe('closed');
    expect(parseFloat(closed.fees ?? '0')).toBeCloseTo(estimatedFees, FEE_PRECISION_DIGITS);
    expect(parseFloat(closed.pnl ?? '0')).toBeCloseTo(-estimatedFees, FEE_PRECISION_DIGITS);
  });
});
