import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { fakeBinance } from '../helpers/fake-binance-exchange';
import type { FakeFuturesPosition } from '../helpers/fake-binance-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

const SYMBOL = 'DOGEUSDT';
const ENTRY_PRICE = '0.12';

const LONG_UNDER_FIVE_USDT: FakeFuturesPosition = { symbol: SYMBOL, positionAmt: '20', entryPrice: ENTRY_PRICE };
const SHORT_UNDER_FIVE_USDT: FakeFuturesPosition = { symbol: SYMBOL, positionAmt: '-20', entryPrice: ENTRY_PRICE };
const LONG_OF_FIVE_USDT_OR_MORE: FakeFuturesPosition = { symbol: SYMBOL, positionAmt: '60', entryPrice: ENTRY_PRICE };

const liveFuturesWallet = async (): Promise<Wallet> => {
  const { user } = await createAuthenticatedUser();
  return createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: encryptApiKey('key'),
    apiSecret: encryptApiKey('secret'),
  });
};

const openExecutionsOf = async (wallet: Wallet) =>
  getTestDatabase()
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'open')));

describe('position sync and an exchange position the app does not know', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeBinance.reset();
  });

  it.each([
    ['a long position under 5 USDT', LONG_UNDER_FIVE_USDT, 'LONG', 20],
    ['a short position under 5 USDT', SHORT_UNDER_FIVE_USDT, 'SHORT', 20],
    ['a long position of 5 USDT or more', LONG_OF_FIVE_USDT_OR_MORE, 'LONG', 60],
  ] as const)('adopts %s as an open trade and sends no order to the exchange', async (_size, position, side, quantity) => {
    fakeBinance.state.futuresPositions = [position];
    const wallet = await liveFuturesWallet();

    await positionSyncService.syncWallet(wallet);

    expect(fakeBinance.state.futuresOrders).toEqual([]);
    expect(fakeBinance.state.futuresPositions).toEqual([position]);
    const adopted = await openExecutionsOf(wallet);
    expect(adopted).toHaveLength(1);
    expect(adopted[0]).toMatchObject({
      userId: wallet.userId,
      symbol: SYMBOL,
      side,
      status: 'open',
      marketType: 'FUTURES',
      entryOrderType: 'MARKET',
      exitSource: 'MANUAL',
      leverage: 1,
    });
    expect(Number(adopted[0]?.quantity)).toBe(quantity);
    expect(Number(adopted[0]?.entryPrice)).toBe(Number(ENTRY_PRICE));
  });

  it('leaves an adopted position under 5 USDT alone on the next sync', async () => {
    fakeBinance.state.futuresPositions = [LONG_UNDER_FIVE_USDT];
    const wallet = await liveFuturesWallet();
    await positionSyncService.syncWallet(wallet);
    const [adopted] = await openExecutionsOf(wallet);

    await positionSyncService.syncWallet(wallet);

    expect(fakeBinance.state.futuresOrders).toEqual([]);
    expect(fakeBinance.state.futuresPositions).toEqual([LONG_UNDER_FIVE_USDT]);
    expect((await openExecutionsOf(wallet)).map((execution) => execution.id)).toEqual([adopted?.id]);
  });
});
