import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { incomeEvents, tradeExecutions } from '../../../db/schema';
import { listUnrecordedResults, totalOf } from '../../../services/income-events';
import { linkIncomeToExecution } from '../../../services/income-events/matcher';
import { createAuthenticatedCaller } from '../../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../../helpers/test-fixtures';

const OPENED_AT = new Date('2026-12-28T10:00:00Z');
const CLOSED_AT = new Date('2026-12-30T10:00:00Z');
const TRADE = 'closed-trade';

describe('results that the statement does not have yet', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);
  beforeEach(cleanupTables);

  const setup = async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', apiKey: 'k', apiSecret: 's', initialBalance: '1000', createdAt: new Date('2026-12-26T00:00:00Z') });
    await db.insert(tradeExecutions).values({
      id: TRADE, userId: user.id, walletId: wallet.id, symbol: 'BTCUSDT', side: 'LONG', status: 'closed', entryPrice: '50000', exitPrice: '50300', quantity: '0.04',
      leverage: 5, marketType: 'FUTURES', openedAt: OPENED_AT, closedAt: CLOSED_AT, pnl: '10', pnlPercent: '2.5', fees: '1.5', accumulatedFunding: '-0.5',
    });
    let nextTranId = 1;
    const addEvent = (incomeType: 'REALIZED_PNL' | 'COMMISSION' | 'FUNDING_FEE', amount: string, options: { executionId?: string; asset?: string; incomeTime?: Date } = {}) =>
      db.insert(incomeEvents).values({
        walletId: wallet.id, userId: user.id, binanceTranId: nextTranId++, incomeType, amount, asset: 'USDT', symbol: 'BTCUSDT', source: 'binance', incomeTime: CLOSED_AT, ...options,
      });
    const caller = createAuthenticatedCaller(user, session);
    const readDay = async () => (await caller.analytics.getDailyPerformance({ walletId: wallet.id, year: 2026, month: 12, tz: 'UTC' })).reduce((sum, { pnl }) => sum + pnl, 0);
    const readHeadline = () => caller.analytics.getPerformance({ walletId: wallet.id, period: 'all', tz: 'UTC' });
    const readCurveEnd = async () => (await caller.analytics.getEquityCurve({ walletId: wallet.id })).at(-1)!.balance;
    return { wallet, addEvent, readDay, readHeadline, readCurveEnd };
  };

  it('completes only what is missing of a trade that just closed, the same on every screen', async () => {
    const { wallet, addEvent, readDay, readHeadline, readCurveEnd } = await setup();
    await addEvent('COMMISSION', '-0.7', { executionId: TRADE, incomeTime: OPENED_AT });
    await addEvent('FUNDING_FEE', '-0.5', { executionId: TRADE, incomeTime: new Date('2026-12-29T16:00:00Z') });

    const [missing] = await listUnrecordedResults(wallet);
    expect(missing).toMatchObject({ realizedPnl: 12, funding: 0 });
    expect(missing!.fees).toBeCloseTo(-0.8);
    expect(totalOf(missing!)).toBeCloseTo(11.2);

    const headline = await readHeadline();
    expect(headline).toMatchObject({ grossPnL: 12, totalFees: -1.5, totalFunding: -0.5, netPnL: 10 });
    expect(await readDay()).toBeCloseTo(10);
    expect(await readCurveEnd()).toBeCloseTo(1010);
  });

  it('leaves the trade to the statement once its close is there', async () => {
    const { wallet, addEvent, readDay, readHeadline } = await setup();
    await addEvent('REALIZED_PNL', '12.2', { executionId: TRADE });
    await addEvent('COMMISSION', '-1.4', { executionId: TRADE });

    expect(await listUnrecordedResults(wallet)).toEqual([]);
    expect((await readHeadline()).netPnL).toBeCloseTo(10.8);
    expect(await readDay()).toBeCloseTo(10.8);
  });

  it('does not count again a close that is stored without a trade', async () => {
    const { wallet, addEvent } = await setup();
    await addEvent('REALIZED_PNL', '12.2', { incomeTime: new Date(CLOSED_AT.getTime() + 800) });

    expect(await listUnrecordedResults(wallet)).toEqual([]);
  });

  it('does not add fees paid in another asset as if they were USDT', async () => {
    const { addEvent, readHeadline } = await setup();
    await addEvent('REALIZED_PNL', '12', { executionId: TRADE });
    await addEvent('COMMISSION', '-0.002', { executionId: TRADE, asset: 'BNB' });

    expect((await readHeadline()).totalFees).toBeCloseTo(0);
  });

  it('gives the opening fee to the trade even when the exchange clock is slightly ahead', async () => {
    const { wallet } = await setup();
    const link = (incomeTime: Date) => linkIncomeToExecution({ walletId: wallet.id, symbol: 'BTCUSDT', incomeType: 'COMMISSION', incomeTime, binanceTranId: 1 });

    expect(await link(new Date(OPENED_AT.getTime() - 158))).toBe(TRADE);
    expect(await link(new Date(OPENED_AT.getTime() - 60_000))).toBeNull();
  });
});
