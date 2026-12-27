import { USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

vi.mock('../../services/encryption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/encryption')>()),
  decryptApiKey: vi.fn((encrypted: string) => encrypted),
}));

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { storeExchangeEntryFill } from '../../services/trading/entry-fill';

const SYMBOL = 'BTCUSDT';
const ENTRY_ORDER_ID = 912345670001;
const QUANTITY = '0.003';
const FILL_PRICE = '49322.1';
const FEE_PRECISION = 8;

type ExchangeTradeRow = Awaited<ReturnType<USDMClient['getAccountTrades']>>[number];

const tradeOfTheEntry = (commission: string, commissionAsset: string): ExchangeTradeRow => ({
  symbol: SYMBOL,
  orderId: ENTRY_ORDER_ID,
  side: 'BUY',
  price: FILL_PRICE,
  qty: QUANTITY,
  commission,
  commissionAsset,
  realizedPnl: '0',
  time: 1,
}) as unknown as ExchangeTradeRow;

const openMarketEntry = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  await createTestOrder({
    userId: user.id,
    walletId: wallet.id,
    orderId: String(ENTRY_ORDER_ID),
    side: 'BUY',
    type: 'MARKET',
    origQty: QUANTITY,
    executedQty: QUANTITY,
    status: 'FILLED',
  });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: FILL_PRICE,
    quantity: QUANTITY,
    entryOrderId: String(ENTRY_ORDER_ID),
    entryOrderType: 'MARKET',
    status: 'open',
    openedAt: new Date(),
    marketType: 'FUTURES',
    leverage: 10,
  });
  return { wallet, executionId };
};

describe('entry fee of a MARKET entry placed from the ticket', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    { commission: '0.07398315', commissionAsset: 'USDT' },
    { commission: '0.00004', commissionAsset: 'BNB' },
  ])('stores the fee with the asset it was paid in: $commissionAsset', async ({ commission, commissionAsset }) => {
    const { wallet, executionId } = await openMarketEntry();
    const tradesRequest = vi
      .spyOn(USDMClient.prototype, 'getAccountTrades')
      .mockResolvedValue([tradeOfTheEntry(commission, commissionAsset)]);

    await storeExchangeEntryFill({ wallet, symbol: SYMBOL, orderId: String(ENTRY_ORDER_ID), executionId, entryPriceSource: 'EXCHANGE' });

    expect(tradesRequest).toHaveBeenCalledWith(expect.objectContaining({ symbol: SYMBOL, orderId: ENTRY_ORDER_ID }));
    const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
    expect(parseFloat(execution!.entryFee ?? '0')).toBeCloseTo(parseFloat(commission), FEE_PRECISION);
    expect(execution!.commissionAsset).toBe(commissionAsset);
  });
});
