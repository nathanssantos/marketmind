import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { incomeEvents, tradeExecutions, wallets } from '../../../db/schema';
import { linkEventsToTheTradesThatHeldThem, linkIncomeToExecution } from '../../../services/income-events/matcher';
import { createAuthenticatedCaller } from '../../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../../helpers/test-fixtures';

const CANCELLED_ORDER = 'cancelled-order';
const HELD_TRADE = 'held-trade';
const ENTRY_AT = new Date('2026-12-27T21:22:23Z');
const EXIT_AT = new Date('2026-12-30T22:20:18Z');
const FUNDING_AT = new Date('2026-12-29T16:00:00Z');

describe('income of a trade', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);
  beforeEach(cleanupTables);

  const setup = async ({ isClosed }: { isClosed: boolean }) => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', apiKey: 'k', apiSecret: 's' });
    await db.update(wallets).set({ marketType: 'FUTURES' }).where(eq(wallets.id, wallet.id));
    const trade = { userId: user.id, walletId: wallet.id, symbol: 'BTCUSDT', side: 'LONG' as const, entryPrice: '49258.45714286', leverage: 5, marketType: 'FUTURES' as const };
    await db.insert(tradeExecutions).values([
      { ...trade, id: CANCELLED_ORDER, status: 'cancelled', quantity: '0.003', openedAt: new Date('2026-12-27T00:32:46Z') },
      {
        ...trade, id: HELD_TRADE, status: isClosed ? 'closed' : 'open', quantity: '0.035', openedAt: ENTRY_AT,
        ...(isClosed ? { closedAt: EXIT_AT, exitPrice: '49655.3', pnl: '12.63179', pnlPercent: '3.66', fees: '1.25771' } : {}),
      },
    ]);
    const addEvent = (event: { binanceTranId: number; incomeType: 'FUNDING_FEE' | 'REALIZED_PNL'; amount: string; incomeTime: Date; executionId?: string }) =>
      db.insert(incomeEvents).values({ ...event, walletId: wallet.id, userId: user.id, asset: 'USDT', symbol: 'BTCUSDT', source: 'binance' });
    const readTrade = async (id: string) => (await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, id)))[0]!;
    return { db, user, session, wallet, addEvent, readTrade };
  };

  it('charges funding to the open position and not to an older cancelled order', async () => {
    const { wallet, addEvent, readTrade } = await setup({ isClosed: false });
    await addEvent({ binanceTranId: 1, incomeType: 'FUNDING_FEE', amount: '-0.86', incomeTime: FUNDING_AT });

    const linkedTo = await linkIncomeToExecution({ walletId: wallet.id, symbol: 'BTCUSDT', incomeType: 'FUNDING_FEE', incomeTime: FUNDING_AT, binanceTranId: 1 });

    expect(linkedTo).toBe(HELD_TRADE);
    expect(Number((await readTrade(HELD_TRADE)).accumulatedFunding)).toBeCloseTo(-0.86);
    expect(Number((await readTrade(CANCELLED_ORDER)).accumulatedFunding)).toBe(0);
  });

  it('takes funding that arrives after the close off the stored result, only once', async () => {
    const { wallet, addEvent, readTrade } = await setup({ isClosed: true });
    await addEvent({ binanceTranId: 1, incomeType: 'FUNDING_FEE', amount: '-0.86', incomeTime: FUNDING_AT });
    const link = () => linkIncomeToExecution({ walletId: wallet.id, symbol: 'BTCUSDT', incomeType: 'FUNDING_FEE', incomeTime: FUNDING_AT, binanceTranId: 1 });

    await link();
    await link();

    const trade = await readTrade(HELD_TRADE);
    expect(Number(trade.pnl)).toBeCloseTo(11.77179, 4);
    expect(Number(trade.pnlPercent)).toBeCloseTo(3.41, 2);
  });

  it('moves events already stored on a cancelled order and counts the day once', async () => {
    const { user, session, wallet, addEvent, readTrade } = await setup({ isClosed: true });
    await addEvent({ binanceTranId: 1, incomeType: 'FUNDING_FEE', amount: '-0.86', incomeTime: FUNDING_AT, executionId: CANCELLED_ORDER });
    await addEvent({ binanceTranId: 2, incomeType: 'REALIZED_PNL', amount: '13.8895', incomeTime: new Date(EXIT_AT.getTime() - 500), executionId: CANCELLED_ORDER });
    const readDay = async () => {
      const days = await createAuthenticatedCaller(user, session).analytics.getDailyPerformance({ walletId: wallet.id, year: 2026, month: 12, tz: 'UTC' });
      return days.find(({ date }) => date === '2026-12-30')?.pnl;
    };
    expect(await readDay()).toBeCloseTo(13.8895);

    expect(await linkEventsToTheTradesThatHeldThem(wallet.id)).toBe(2);
    expect(await linkEventsToTheTradesThatHeldThem(wallet.id)).toBe(0);

    expect(await readDay()).toBeCloseTo(13.8895);
    expect(Number((await readTrade(HELD_TRADE)).pnl)).toBeCloseTo(11.77179, 4);
  });
});
