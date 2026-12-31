import { USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, wallets, type Wallet } from '../../db/schema';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { generateEntityId } from '../../utils/id';

const { placeStop } = vi.hoisted(() => ({ placeStop: vi.fn() }));

vi.mock('../../services/account/encryption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/account/encryption')>()),
  decryptApiKey: vi.fn((encrypted: string) => encrypted),
}));
vi.mock('../../services/auto-trading/auto-trading', () => ({ autoTradingService: { createStopLossOrder: placeStop, createTakeProfitOrder: vi.fn() } }));

import { protectMarketOrder } from '../../routers/futures-trading/protect-market-order';
import { auditFees } from '../../services/audit/audit-fees-balance-pnl';
import type { AuditContext } from '../../services/audit/audit-types';
import { createBinanceFuturesClient } from '../../services/binance/binance-futures-client';
import { forgetCommissionPrices } from '../../services/wallets/commission-in-quote-asset';
import { logger } from '../../logging/logger';
import { resolveOrphanedExecutionExit } from '../../services/executions/orphaned-execution-exit';
import { fetchActualFeesFromExchange, fetchMissingEntryFee } from '../../services/position-monitor/fee-reconciliation';

const SYMBOL = 'BTCUSDT';
const ENTRY_ORDER_ID = 912345670001;
const EXIT_ORDER_ID = 912345670002;
const BNB_PRICE = '600';
const ENTRY_FEE_IN_BNB = '0.002';
const EXIT_FEE_IN_BNB = '0.003';
const ENTRY_FEE_IN_USDT = 1.2;
const EXIT_FEE_IN_USDT = 1.8;
const GROSS_PNL = 100;
const DECIMALS = 6;
const HOUR = 3_600_000;
const HALF_AN_HOUR = HOUR / 2;
const BNB_PRICE_TODAY = '900';

const trade = (orderId: number, side: 'BUY' | 'SELL', price: string, commission: string, realizedPnl: string) => ({
  symbol: SYMBOL, orderId, side, price, qty: '0.1', commission, commissionAsset: 'BNB', realizedPnl, time: Date.now() - HALF_AN_HOUR,
});

const TRADES = [trade(ENTRY_ORDER_ID, 'BUY', '50000', ENTRY_FEE_IN_BNB, '0'), trade(EXIT_ORDER_ID, 'SELL', '51000', EXIT_FEE_IN_BNB, String(GROSS_PNL))];

const bnbCosts = (price: string | null): void => {
  vi.spyOn(USDMClient.prototype, 'getKlines').mockImplementation(async ({ startTime }) =>
{
    const close = Number(startTime) < Date.now() - HALF_AN_HOUR / 2 ? price : BNB_PRICE_TODAY;
    return (close ? [[startTime, close, close, close, close]] : []) as never;
  });
};

const recordTrade = async (columns: Partial<typeof tradeExecutions.$inferInsert> = {}) => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'test-api-key', apiSecret: 'test-api-secret' });
  await createTestOrder({
    userId: user.id, walletId: wallet.id, orderId: String(ENTRY_ORDER_ID), side: 'BUY', type: 'MARKET', origQty: '0.1', executedQty: '0.1', status: 'FILLED',
  });
  const id = generateEntityId();
  const [execution] = await getTestDatabase().insert(tradeExecutions).values({
    id, userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: '50000', quantity: '0.1', leverage: 1,
    status: 'open', marketType: 'FUTURES', openedAt: new Date(Date.now() - HOUR), entryOrderId: String(ENTRY_ORDER_ID),
    entryFee: ENTRY_FEE_IN_BNB, commissionAsset: 'BNB', ...columns,
  }).returning();
  return { user, wallet: wallet as Wallet, execution: execution! };
};

const readTrade = async (id: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
  return row!;
};

describe('fees paid in BNB when a trade closes', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    forgetCommissionPrices();
    vi.spyOn(USDMClient.prototype, 'getAccountTrades').mockImplementation(async ({ orderId }) =>
      TRADES.filter((row) => orderId === undefined || row.orderId === orderId) as never);
    bnbCosts(BNB_PRICE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('are converted for a trade the sync closes, whatever its row stored', async () => {
    const { wallet, execution } = await recordTrade();

    const exit = await resolveOrphanedExecutionExit(createBinanceFuturesClient(wallet), execution);

    expect(exit.entryFeeAsset).toBe('USDT');
    expect(exit.entryFee).toBeCloseTo(ENTRY_FEE_IN_USDT, DECIMALS);
    expect(exit.exitFee).toBeCloseTo(EXIT_FEE_IN_USDT, DECIMALS);
    expect(exit.pnl).toBeCloseTo(GROSS_PNL - ENTRY_FEE_IN_USDT - EXIT_FEE_IN_USDT, DECIMALS);
  });

  it('are left out of the result, never counted as USDT, when BNB has no price', async () => {
    bnbCosts(null);
    const { wallet, execution } = await recordTrade();

    const exit = await resolveOrphanedExecutionExit(createBinanceFuturesClient(wallet), execution);

    expect(exit).toMatchObject({ entryFee: 0, exitFee: 0, entryFeeAsset: 'USDT' });
    expect(exit.pnl).toBeCloseTo(GROSS_PNL, DECIMALS);
  });

  it('stay on the row in BNB when the fills cannot be read', async () => {
    vi.spyOn(USDMClient.prototype, 'getAccountTrades').mockRejectedValue(new Error('exchange unavailable'));
    const { wallet, execution } = await recordTrade();

    const exit = await resolveOrphanedExecutionExit(createBinanceFuturesClient(wallet), execution);

    expect(exit).toMatchObject({ exitPrice: 0, entryFee: parseFloat(ENTRY_FEE_IN_BNB), entryFeeAsset: 'BNB' });
  });

  it('are converted for a trade the price monitor closes', async () => {
    const { wallet, execution } = await recordTrade();

    const synced = await fetchActualFeesFromExchange({
      wallet,
      execution,
      entryPrice: 50000,
      exitPrice: 51000,
      quantity: 0.1,
      accumulatedFunding: 0,
      actualEntryFeeFromRecord: 0,
      estimatedExitFee: 2,
    });
    expect(synced.actualFees).toBeCloseTo(ENTRY_FEE_IN_USDT + EXIT_FEE_IN_USDT, DECIMALS);

    const missing = await fetchMissingEntryFee(wallet, execution, {
      actualEntryFee: 0, actualExitFee: 2, actualExitPrice: 51000, accumulatedFunding: 0, entryPrice: 50000, quantity: 0.1,
    });
    expect(missing.actualEntryFee).toBeCloseTo(ENTRY_FEE_IN_USDT, DECIMALS);
  });

  it('do not replace a good stored entry fee with a partial one in the price monitor', async () => {
    bnbCosts(null);
    const { wallet, execution } = await recordTrade({ entryFee: '1.2', commissionAsset: 'USDT' });

    const synced = await fetchActualFeesFromExchange({
      wallet,
      execution,
      entryPrice: 50000,
      exitPrice: 51000,
      quantity: 0.1,
      accumulatedFunding: 0,
      actualEntryFeeFromRecord: ENTRY_FEE_IN_USDT,
      estimatedExitFee: 2,
    });

    expect(synced.actualEntryFee).toBe(ENTRY_FEE_IN_USDT);
  });

  describe('in the startup audit', () => {
    const RAW = { entryFee: ENTRY_FEE_IN_BNB, exitFee: EXIT_FEE_IN_BNB, commissionAsset: 'BNB', pnl: '99.995' };
    const CONVERTED = { entryFee: '1.2', exitFee: '1.8', commissionAsset: 'USDT', pnl: '97' };

    const recordClosedTrade = (columns: Partial<typeof tradeExecutions.$inferInsert>) =>
      recordTrade({ status: 'closed', exitPrice: '51000', closedAt: new Date(), ...columns });

    const audit = (wallet: Wallet, dryRun = false): Promise<void> =>
      auditFees({ wallet, client: createBinanceFuturesClient(wallet), dryRun, feesRateMs: 0, summary: { checked: 0, fixed: 0 } } as unknown as AuditContext);

    const feesAndResult = async (id: string) => {
      const { entryFee, exitFee, fees, pnl, commissionAsset } = await readTrade(id);
      return { entryFee: parseFloat(entryFee!), exitFee: parseFloat(exitFee!), fees: parseFloat(fees ?? '0'), pnl: parseFloat(pnl!), commissionAsset };
    };

    it.each([
      ['raw BNB amounts', RAW],
      ['a raw BNB exit fee and no asset on the row', { ...RAW, entryFee: '1.2', commissionAsset: null }],
      ['fees left out for want of a price', { ...RAW, entryFee: '0', exitFee: '0', commissionAsset: 'USDT' }],
    ])('are corrected at the price of the trade when the row stores %s', async (_stored, columns) => {
      const { wallet, execution } = await recordClosedTrade(columns);

      await audit(wallet);

      const row = await feesAndResult(execution.id);
      expect(row.entryFee).toBeCloseTo(ENTRY_FEE_IN_USDT, DECIMALS);
      expect(row.exitFee).toBeCloseTo(EXIT_FEE_IN_USDT, DECIMALS);
      expect(row.fees).toBeCloseTo(ENTRY_FEE_IN_USDT + EXIT_FEE_IN_USDT, DECIMALS);
      expect(row.pnl).toBeCloseTo(GROSS_PNL - ENTRY_FEE_IN_USDT - EXIT_FEE_IN_USDT, DECIMALS);
      expect(row.commissionAsset).toBe('USDT');
    });

    it('leave a row alone that already stores another converted amount', async () => {
      const { wallet, execution } = await recordClosedTrade({ ...CONVERTED, entryFee: '1.25', exitFee: '1.7' });

      await audit(wallet);

      expect(await readTrade(execution.id)).toEqual(execution);
    });

    it('change nothing the second time', async () => {
      const { wallet, execution } = await recordClosedTrade(RAW);
      await audit(wallet);
      const corrected = await readTrade(execution.id);
      forgetCommissionPrices();

      await audit(wallet);

      expect(await readTrade(execution.id)).toEqual(corrected);
    });

    it('change nothing in a dry run', async () => {
      const { wallet, execution } = await recordClosedTrade(RAW);

      await audit(wallet, true);

      expect(await readTrade(execution.id)).toEqual(execution);
    });

    it('do not move the wallet balance', async () => {
      const { wallet } = await recordClosedTrade(RAW);

      await audit(wallet);

      const [row] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, wallet.id));
      expect(row).toEqual(wallet);
    });

    it('go to the log with the old and the new values', async () => {
      const info = vi.spyOn(logger, 'info');
      const { wallet, execution } = await recordClosedTrade(RAW);

      await audit(wallet);

      const [details] = info.mock.calls.find(([, message]) => String(message).includes('Fee or funding discrepancy')) as unknown as [Record<string, Record<string, unknown>>];
      expect(details['executionId']).toBe(execution.id);
      expect(details['stored']).toMatchObject({ commissionAsset: 'BNB', entryFee: execution.entryFee, exitFee: execution.exitFee, pnl: execution.pnl });
      expect(details['corrected']).toMatchObject({ commissionAsset: 'USDT' });
      expect(details['corrected']?.['pnl']).toBeCloseTo(GROSS_PNL - ENTRY_FEE_IN_USDT - EXIT_FEE_IN_USDT, DECIMALS);
    });

    it.each([
      ['converted', CONVERTED],
      ['raw', { ...RAW, entryFee: '0.02', exitFee: '0.03', pnl: '99.95' }],
    ])('leave a row with %s fees untouched when BNB has no price', async (_stored, columns) => {
      bnbCosts(null);
      vi.spyOn(USDMClient.prototype, 'getAccountTrades').mockResolvedValue([
        trade(ENTRY_ORDER_ID, 'BUY', '50000', '0.02', '0'),
        trade(EXIT_ORDER_ID, 'SELL', '51000', '0.03', String(GROSS_PNL)),
      ] as never);
      const { wallet, execution } = await recordClosedTrade(columns);

      await audit(wallet);

      expect(await readTrade(execution.id)).toEqual(execution);
    });
  });

  it('are stored in BNB, without asking a price, when the entry is recorded under the write lock', async () => {
    const { user, wallet, execution } = await recordTrade();
    await getTestDatabase().delete(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    placeStop.mockResolvedValue({ isAlgoOrder: true, algoId: '912345670009' });

    await protectMarketOrder({
      db: getTestDatabase() as never,
      userId: user.id,
      wallet: wallet as never,
      order: { walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: '0.1', stopLoss: '48000' },
      placed: { orderId: String(ENTRY_ORDER_ID), avgPrice: '0' },
      leverage: 1,
    });

    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    expect(row).toMatchObject({ commissionAsset: 'BNB' });
    expect(parseFloat(row!.entryFee!)).toBe(parseFloat(ENTRY_FEE_IN_BNB));
    expect(USDMClient.prototype.getKlines).not.toHaveBeenCalled();
  });
});
