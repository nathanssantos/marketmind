import { USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

vi.mock('../../services/account/encryption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/account/encryption')>()),
  decryptApiKey: vi.fn((encrypted: string) => encrypted),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { forgetCommissionPrices } from '../../services/wallets/commission-in-quote-asset';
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
    { source: 'a USDT fee as it was paid', commission: '0.07398315', commissionAsset: 'USDT', closes: ['600'], stored: 0.07398315, storedAsset: 'USDT' },
    { source: 'a BNB fee at the BNB price of the fill minute', commission: '0.00004', commissionAsset: 'BNB', closes: ['600'], stored: 0.024, storedAsset: 'USDT' },
    { source: 'a BNB fee as it was paid when BNB has no price', commission: '0.00004', commissionAsset: 'BNB', closes: [], stored: 0.00004, storedAsset: 'BNB' },
  ])('stores $source', async ({ commission, commissionAsset, closes, stored, storedAsset }) => {
    forgetCommissionPrices();
    vi.spyOn(USDMClient.prototype, 'getKlines').mockResolvedValue(closes.map((close) => [0, close, close, close, close]) as never);
    const { wallet, executionId } = await openMarketEntry();
    const tradesRequest = vi
      .spyOn(USDMClient.prototype, 'getAccountTrades')
      .mockResolvedValue([tradeOfTheEntry(commission, commissionAsset)]);

    await storeExchangeEntryFill({ wallet, symbol: SYMBOL, orderId: String(ENTRY_ORDER_ID), executionId, entryPriceSource: 'EXCHANGE' });

    expect(tradesRequest).toHaveBeenCalledWith(expect.objectContaining({ symbol: SYMBOL, orderId: ENTRY_ORDER_ID }));
    const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
    expect(parseFloat(execution!.entryFee ?? '0')).toBeCloseTo(stored, FEE_PRECISION);
    expect(execution!.commissionAsset).toBe(storedAsset);
  });
});
