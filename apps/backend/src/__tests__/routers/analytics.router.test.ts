import type { PositionSide } from '@marketmind/types';
import { TRPCError } from '@trpc/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { incomeEvents, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { setupTestDatabase, teardownTestDatabase, cleanupTables, getTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';
import { createAuthenticatedCaller } from '../helpers/test-caller';

const createTestTradeExecution = async (options: {
  userId: string;
  walletId: string;
  symbol?: string;
  side?: PositionSide;
  status?: 'open' | 'closed' | 'cancelled' | 'pending';
  setupType?: string;
  pnl?: string;
  fees?: string;
  openedAt?: Date;
  closedAt?: Date;
  exitPrice?: string | null;
  exitReason?: string | null;
}) => {
  const db = getTestDatabase();
  const {
    userId,
    walletId,
    symbol = 'BTCUSDT',
    side = 'LONG',
    status = 'closed',
    setupType = 'larry-williams-9-1',
    pnl = '100',
    fees = '1',
    openedAt = new Date(),
    closedAt = new Date(),
    exitPrice = status === 'closed' ? '50100' : null,
    exitReason = null,
  } = options;

  const [execution] = await db
    .insert(tradeExecutions)
    .values({
      id: generateEntityId(),
      userId,
      walletId,
      symbol,
      side,
      status,
      setupType,
      entryPrice: '50000',
      quantity: '0.1',
      stopLoss: '49000',
      takeProfit: '52000',
      pnl: status === 'closed' ? pnl : null,
      fees: status === 'closed' ? fees : null,
      exitPrice,
      exitReason,
      openedAt,
      closedAt: status === 'closed' ? closedAt : null,
    })
    .returning();

  return execution!;
};

describe('Analytics Router', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  describe('getPerformance', () => {
    it('should calculate performance metrics', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '200',
        fees: '2',
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '-100',
        fees: '1',
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '150',
        fees: '1.5',
      });

      const result = await caller.analytics.getPerformance({
        walletId: wallet.id,
      });

      expect(result.totalTrades).toBe(3);
      expect(result.winningTrades).toBe(2);
      expect(result.losingTrades).toBe(1);
      expect(result.winRate).toBeCloseTo(66.67, 1);
      expect(result.netPnL).toBeCloseTo(250, 0);
    });

    it('should return zeros for empty wallet', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper' });
      const caller = createAuthenticatedCaller(user, session);

      const result = await caller.analytics.getPerformance({
        walletId: wallet.id,
      });

      expect(result.totalTrades).toBe(0);
      expect(result.winRate).toBe(0);
      expect(result.netPnL).toBe(0);
    });

    it('should filter by period', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper' });
      const caller = createAuthenticatedCaller(user, session);

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
      const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
      const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '100',
        openedAt: twoHoursAgo,
        closedAt: twoHoursAgo,
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '200',
        openedAt: threeDaysAgo,
        closedAt: threeDaysAgo,
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '300',
        openedAt: twoWeeksAgo,
        closedAt: twoWeeksAgo,
      });

      const dayResult = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'day',
      });

      const weekResult = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'week',
      });

      const monthResult = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'month',
      });

      expect(dayResult.totalTrades).toBe(1);
      expect(weekResult.totalTrades).toBe(2);
      expect(monthResult.totalTrades).toBe(3);
    });

    it('should keep totalReturn sign-consistent with netPnL across periods', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
      const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '500',
        fees: '5',
        openedAt: oneHourAgo,
        closedAt: oneHourAgo,
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '-2000',
        fees: '5',
        openedAt: tenDaysAgo,
        closedAt: tenDaysAgo,
      });

      const dayResult = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'day' });
      const monthResult = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'month' });

      expect(dayResult.netPnL).toBeGreaterThan(0);
      expect(dayResult.totalReturn).toBeGreaterThan(0);
      expect(Math.sign(dayResult.netPnL)).toBe(Math.sign(dayResult.totalReturn));

      expect(monthResult.netPnL).toBeLessThan(0);
      expect(monthResult.totalReturn).toBeLessThan(0);
      expect(Math.sign(monthResult.netPnL)).toBe(Math.sign(monthResult.totalReturn));
    });

    it('falls back to per-trade fields when no income events exist (paper-wallet path)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const recent = new Date(now.getTime() - 60 * 60 * 1000);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '100',
        fees: '1',
        openedAt: recent,
        closedAt: recent,
      });
      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '200',
        fees: '1',
        openedAt: recent,
        closedAt: recent,
      });
      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '-50',
        fees: '1',
        openedAt: recent,
        closedAt: recent,
      });

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'day' });

      expect(result.netPnL).toBeCloseTo(250, 0);
      expect(result.grossPnL).toBeCloseTo(253, 0);
      expect(result.totalFees).toBeCloseTo(-3, 0);
    });

    it('uses incomeEvents as ground truth for netPnL/totalFees/totalFunding when present', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const recent = new Date(now.getTime() - 60 * 60 * 1000);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '500',
        fees: '20',
        openedAt: recent,
        closedAt: recent,
      });

      await db.insert(incomeEvents).values([
        {
          userId: user.id,
          walletId: wallet.id,
          binanceTranId: 1,
          incomeType: 'REALIZED_PNL',
          amount: '500',
          asset: 'USDT',
          symbol: 'BTCUSDT',
          incomeTime: recent,
          source: 'binance',
        },
        {
          userId: user.id,
          walletId: wallet.id,
          binanceTranId: 2,
          incomeType: 'COMMISSION',
          amount: '-8',
          asset: 'USDT',
          symbol: 'BTCUSDT',
          incomeTime: recent,
          source: 'binance',
        },
      ]);

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.grossPnL).toBeCloseTo(500, 1);
      expect(result.totalFees).toBeCloseTo(-8, 1);
      expect(result.totalFunding).toBeCloseTo(0, 1);
      expect(result.netPnL).toBeCloseTo(492, 1);

      expect(result.avgWin).toBeCloseTo(500, 1);
      expect(result.winningTrades).toBe(1);
    });

    it('keeps Total Return sign-consistent with Net PnL (income-events-based)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        initialBalance: '1000',
        currentBalance: '700',
        totalDeposits: '0',
        totalWithdrawals: '0',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const recent = new Date(now.getTime() - 60 * 60 * 1000);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '100',
        fees: '1',
        openedAt: recent,
        closedAt: recent,
      });
      await db.insert(incomeEvents).values({
        userId: user.id,
        walletId: wallet.id,
        binanceTranId: 1,
        incomeType: 'REALIZED_PNL',
        amount: '100',
        asset: 'USDT',
        symbol: 'BTCUSDT',
        incomeTime: recent,
        source: 'binance',
      });

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.netPnL).toBeGreaterThan(0);
      expect(result.totalReturn).toBeGreaterThan(0);
      expect(result.totalReturn).toBeCloseTo(10, 1);
    });
  });

  describe('getDailyPerformance', () => {
    it('falls back to trade-level pnl when income events have not synced yet (regression: daily PnL stuck after close)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      const today = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '300',
        fees: '1',
        openedAt: today,
        closedAt: today,
      });

      const result = await caller.analytics.getDailyPerformance({
        walletId: wallet.id,
        year: today.getFullYear(),
        month: today.getMonth() + 1,
      });

      const fmt = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
      const todayKey = fmt.format(today);
      const todayBucket = result.find((d) => d.date === todayKey);
      expect(todayBucket).toBeDefined();
      expect(todayBucket?.pnl).toBeCloseTo(300, 0);
      expect(todayBucket?.tradesCount).toBe(1);
      expect(todayBucket?.wins).toBe(1);
    });

    it('prefers Binance income ledger over DB trade pnl once trades are linked (matches Binance widget)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();

      const today = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const t1 = await createTestTradeExecution({
        userId: user.id, walletId: wallet.id, status: 'closed',
        pnl: '20', openedAt: today, closedAt: today,
      });
      const t2 = await createTestTradeExecution({
        userId: user.id, walletId: wallet.id, status: 'closed',
        pnl: '20', openedAt: today, closedAt: today,
      });
      const t3 = await createTestTradeExecution({
        userId: user.id, walletId: wallet.id, status: 'closed',
        pnl: '50', openedAt: today, closedAt: today,
      });

      await db.insert(incomeEvents).values([
        {
          userId: user.id, walletId: wallet.id, binanceTranId: 1,
          incomeType: 'REALIZED_PNL', amount: '20', asset: 'USDT',
          symbol: 'BTCUSDT', incomeTime: today, source: 'binance',
          executionId: t1.id,
        },
        {
          userId: user.id, walletId: wallet.id, binanceTranId: 2,
          incomeType: 'REALIZED_PNL', amount: '20', asset: 'USDT',
          symbol: 'BTCUSDT', incomeTime: today, source: 'binance',
          executionId: t2.id,
        },
        {
          userId: user.id, walletId: wallet.id, binanceTranId: 3,
          incomeType: 'REALIZED_PNL', amount: '50', asset: 'USDT',
          symbol: 'BTCUSDT', incomeTime: today, source: 'binance',
          executionId: t3.id,
        },
        {
          userId: user.id, walletId: wallet.id, binanceTranId: 4,
          incomeType: 'COMMISSION', amount: '-15', asset: 'USDT',
          symbol: 'BTCUSDT', incomeTime: today, source: 'binance',
        },
        {
          userId: user.id, walletId: wallet.id, binanceTranId: 5,
          incomeType: 'FUNDING_FEE', amount: '-5', asset: 'USDT',
          symbol: 'BTCUSDT', incomeTime: today, source: 'binance',
        },
      ]);

      const result = await caller.analytics.getDailyPerformance({
        walletId: wallet.id,
        year: today.getUTCFullYear(),
        month: today.getUTCMonth() + 1,
      });

      const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
      const todayKey = fmt.format(today);
      const todayBucket = result.find((d) => d.date === todayKey);
      expect(todayBucket?.tradesCount).toBe(3);
      expect(todayBucket?.pnl).toBeCloseTo(70, 0);
    });

    it('combines incomeSum with unsynced trade pnl when only some trades are linked (2nd close mid-sync)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id, walletType: 'paper', initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();

      const today = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();

      const t1 = await createTestTradeExecution({
        userId: user.id, walletId: wallet.id, status: 'closed',
        pnl: '40', openedAt: today, closedAt: today,
      });
      await db.insert(incomeEvents).values({
        userId: user.id, walletId: wallet.id, binanceTranId: 100,
        incomeType: 'REALIZED_PNL', amount: '40', asset: 'USDT',
        symbol: 'BTCUSDT', incomeTime: today, source: 'binance',
        executionId: t1.id,
      });

      await createTestTradeExecution({
        userId: user.id, walletId: wallet.id, status: 'closed',
        pnl: '25', openedAt: today, closedAt: today,
      });

      const result = await caller.analytics.getDailyPerformance({
        walletId: wallet.id,
        year: today.getUTCFullYear(),
        month: today.getUTCMonth() + 1,
      });

      const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
      const todayKey = fmt.format(today);
      const todayBucket = result.find((d) => d.date === todayKey);
      expect(todayBucket?.tradesCount).toBe(2);
      expect(todayBucket?.pnl).toBeCloseTo(65, 0);
    });

    it('excludes orphan execs (exit_price=NULL) from the daily DB sum (regression: phantom -$11k loss in widget)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id, walletType: 'paper', initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      const today = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      await createTestTradeExecution({
        userId: user.id, walletId: wallet.id, status: 'closed',
        pnl: '50', openedAt: today, closedAt: today,
      });
      await createTestTradeExecution({
        userId: user.id, walletId: wallet.id, status: 'closed',
        pnl: '-11656', openedAt: today, closedAt: today,
        exitPrice: null, exitReason: 'SYNC_INCOMPLETE',
      });

      const result = await caller.analytics.getDailyPerformance({
        walletId: wallet.id,
        year: today.getFullYear(),
        month: today.getMonth() + 1,
      });

      const fmt = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
      const todayKey = fmt.format(today);
      const todayBucket = result.find((d) => d.date === todayKey);
      expect(todayBucket?.pnl).toBeCloseTo(50, 0);
      expect(todayBucket?.tradesCount).toBe(1);
    });

    it('falls back to incomeSum on days with NO closed trades (funding-only days)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id, walletType: 'paper', initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();

      const today = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      await db.insert(incomeEvents).values({
        userId: user.id, walletId: wallet.id, binanceTranId: 99,
        incomeType: 'FUNDING_FEE', amount: '-3.5', asset: 'USDT',
        symbol: 'BTCUSDT', incomeTime: today, source: 'binance',
      });

      const result = await caller.analytics.getDailyPerformance({
        walletId: wallet.id,
        year: today.getFullYear(),
        month: today.getMonth() + 1,
      });

      const fmt = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
      const todayKey = fmt.format(today);
      const todayBucket = result.find((d) => d.date === todayKey);
      expect(todayBucket?.tradesCount).toBe(0);
      expect(todayBucket?.pnl).toBeCloseTo(-3.5, 1);
    });
  });

  describe('getSetupStats', () => {
    it('should group stats by setup type', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper' });
      const caller = createAuthenticatedCaller(user, session);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        setupType: 'larry-williams-9-1',
        pnl: '100',
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        setupType: 'larry-williams-9-1',
        pnl: '150',
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        setupType: 'larry-williams-9-2',
        pnl: '-50',
      });

      const result = await caller.analytics.getSetupStats({
        walletId: wallet.id,
      });

      expect(result).toHaveLength(2);

      const setup91 = result.find((s) => s.setupType === 'larry-williams-9-1');
      const setup92 = result.find((s) => s.setupType === 'larry-williams-9-2');

      expect(setup91?.totalTrades).toBe(2);
      expect(setup91?.winningTrades).toBe(2);
      expect(setup91?.totalPnL).toBe(250);
      expect(setup91?.winRate).toBe(100);

      expect(setup92?.totalTrades).toBe(1);
      expect(setup92?.losingTrades).toBe(1);
      expect(setup92?.totalPnL).toBe(-50);
    });

    it('should sort by total PnL descending', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper' });
      const caller = createAuthenticatedCaller(user, session);

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        setupType: 'setup-a',
        pnl: '50',
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        setupType: 'setup-b',
        pnl: '200',
      });

      await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        setupType: 'setup-c',
        pnl: '100',
      });

      const result = await caller.analytics.getSetupStats({
        walletId: wallet.id,
      });

      expect(result[0]!.setupType).toBe('setup-b');
      expect(result[1]!.setupType).toBe('setup-c');
      expect(result[2]!.setupType).toBe('setup-a');
    });
  });

  describe('getEquityCurve', () => {
    it('should return equity curve with initial balance', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      const result = await caller.analytics.getEquityCurve({
        walletId: wallet.id,
      });

      expect(result).toHaveLength(1);
      expect(result[0]!.balance).toBe(10000);
      expect(result[0]!.pnl).toBe(0);
    });

    it('should build equity curve from trades', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();

      const now = Date.now();
      const date1 = new Date(now + 1000);
      const date2 = new Date(now + 2000);
      const date3 = new Date(now + 3000);

      const exec1 = await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '100',
        openedAt: date1,
        closedAt: date1,
      });

      const exec2 = await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '-50',
        openedAt: date2,
        closedAt: date2,
      });

      const exec3 = await createTestTradeExecution({
        userId: user.id,
        walletId: wallet.id,
        status: 'closed',
        pnl: '200',
        openedAt: date3,
        closedAt: date3,
      });

      await db.insert(incomeEvents).values([
        { walletId: wallet.id, userId: user.id, binanceTranId: -1001, incomeType: 'REALIZED_PNL', amount: '100', asset: 'USDT', symbol: 'BTCUSDT', executionId: exec1.id, source: 'paper', incomeTime: date1 },
        { walletId: wallet.id, userId: user.id, binanceTranId: -1002, incomeType: 'REALIZED_PNL', amount: '-50', asset: 'USDT', symbol: 'BTCUSDT', executionId: exec2.id, source: 'paper', incomeTime: date2 },
        { walletId: wallet.id, userId: user.id, binanceTranId: -1003, incomeType: 'REALIZED_PNL', amount: '200', asset: 'USDT', symbol: 'BTCUSDT', executionId: exec3.id, source: 'paper', incomeTime: date3 },
      ]);

      const result = await caller.analytics.getEquityCurve({
        walletId: wallet.id,
      });

      expect(result).toHaveLength(4);
      expect(result[0]!.balance).toBe(10000);
      expect(result[1]!.balance).toBe(10100);
      expect(result[2]!.balance).toBe(10050);
      expect(result[3]!.balance).toBe(10250);
    });

    it('should throw for non-existent wallet', async () => {
      const { user, session } = await createAuthenticatedUser();
      const caller = createAuthenticatedCaller(user, session);

      await expect(
        caller.analytics.getEquityCurve({
          walletId: 'non-existent-wallet',
        })
      ).rejects.toThrow(TRPCError);
    });

    it('seeds equity at initialBalance (not effectiveCapital) so transfers don\'t double-count', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        initialBalance: '1000',
        totalDeposits: '500',
        totalWithdrawals: '0',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();
      const now = Date.now();

      await db.insert(incomeEvents).values({
        userId: user.id,
        walletId: wallet.id,
        binanceTranId: 1,
        incomeType: 'TRANSFER',
        amount: '500',
        asset: 'USDT',
        symbol: null,
        incomeTime: new Date(now + 1000),
        source: 'binance',
      });

      const result = await caller.analytics.getEquityCurve({ walletId: wallet.id });

      expect(result[0]!.balance).toBe(1000);
      expect(result[0]!.cumulativeNetTransfers).toBe(0);
      expect(result[1]!.balance).toBe(1500);
      expect(result[1]!.cumulativeNetTransfers).toBe(500);
    });

    it('returns separate cumulative series for PnL, fees, funding and net transfers', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();
      const now = Date.now();

      await db.insert(incomeEvents).values([
        { userId: user.id, walletId: wallet.id, binanceTranId: 1, incomeType: 'REALIZED_PNL', amount: '300', asset: 'USDT', symbol: 'BTCUSDT', incomeTime: new Date(now + 1000), source: 'binance' },
        { userId: user.id, walletId: wallet.id, binanceTranId: 2, incomeType: 'COMMISSION', amount: '-12', asset: 'USDT', symbol: 'BTCUSDT', incomeTime: new Date(now + 2000), source: 'binance' },
        { userId: user.id, walletId: wallet.id, binanceTranId: 3, incomeType: 'FUNDING_FEE', amount: '-3', asset: 'USDT', symbol: 'BTCUSDT', incomeTime: new Date(now + 3000), source: 'binance' },
        { userId: user.id, walletId: wallet.id, binanceTranId: 4, incomeType: 'TRANSFER', amount: '200', asset: 'USDT', symbol: null, incomeTime: new Date(now + 4000), source: 'binance' },
      ]);

      const result = await caller.analytics.getEquityCurve({ walletId: wallet.id });

      const last = result[result.length - 1]!;
      expect(last.cumulativePnl).toBe(300);
      expect(last.cumulativeFees).toBe(-12);
      expect(last.cumulativeFunding).toBe(-3);
      expect(last.cumulativeNetTransfers).toBe(200);
      expect(last.balance).toBe(10485);
    });

    it('breakeven derived as initialBalance + cumulativeNetTransfers stays consistent', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'live',
        initialBalance: '5000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();
      const now = Date.now();

      await db.insert(incomeEvents).values([
        { userId: user.id, walletId: wallet.id, binanceTranId: 1, incomeType: 'REALIZED_PNL', amount: '150', asset: 'USDT', symbol: 'BTCUSDT', incomeTime: new Date(now + 1000), source: 'binance' },
        { userId: user.id, walletId: wallet.id, binanceTranId: 2, incomeType: 'TRANSFER', amount: '1000', asset: 'USDT', symbol: null, incomeTime: new Date(now + 2000), source: 'binance' },
        { userId: user.id, walletId: wallet.id, binanceTranId: 3, incomeType: 'TRANSFER', amount: '-300', asset: 'USDT', symbol: null, incomeTime: new Date(now + 3000), source: 'binance' },
      ]);

      const result = await caller.analytics.getEquityCurve({ walletId: wallet.id });

      const initialBalance = 5000;
      const breakevenAt = (cumulativeNetTransfers: number) => initialBalance + cumulativeNetTransfers;

      expect(breakevenAt(result[0]!.cumulativeNetTransfers)).toBe(5000);
      expect(breakevenAt(result[1]!.cumulativeNetTransfers)).toBe(5000);
      expect(breakevenAt(result[2]!.cumulativeNetTransfers)).toBe(6000);
      expect(breakevenAt(result[3]!.cumulativeNetTransfers)).toBe(5700);

      const last = result[result.length - 1]!;
      expect(last.balance - breakevenAt(last.cumulativeNetTransfers)).toBeCloseTo(150, 1);
    });
  });

  describe('getPerformance — new analytics fields', () => {
    it('breaks down LONG vs SHORT with their own win rate and PnL', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
      const caller = createAuthenticatedCaller(user, session);
      const recent = new Date(Date.now() - 60 * 60 * 1000);

      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', side: 'LONG', pnl: '100', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', side: 'LONG', pnl: '100', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', side: 'LONG', pnl: '-50', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', side: 'SHORT', pnl: '80', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', side: 'SHORT', pnl: '-50', openedAt: recent, closedAt: recent });

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.long).not.toBeNull();
      expect(result.long!.trades).toBe(3);
      expect(result.long!.winRate).toBeCloseTo(66.67, 1);
      expect(result.long!.netPnL).toBeCloseTo(150, 1);

      expect(result.short).not.toBeNull();
      expect(result.short!.trades).toBe(2);
      expect(result.short!.winRate).toBeCloseTo(50, 1);
      expect(result.short!.netPnL).toBeCloseTo(30, 1);
    });

    it('returns null for sides with no trades (renderer hides the column)', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
      const caller = createAuthenticatedCaller(user, session);
      const recent = new Date(Date.now() - 60 * 60 * 1000);

      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', side: 'LONG', pnl: '100', openedAt: recent, closedAt: recent });

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.long).not.toBeNull();
      expect(result.short).toBeNull();
    });

    it('computes longest win/loss streaks from chronologically ordered closes', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
      const caller = createAuthenticatedCaller(user, session);
      const t0 = Date.now() - 10 * 60 * 60 * 1000;

      const pnls = ['100', '50', '75', '-30', '-20', '40', '-10'];
      for (let i = 0; i < pnls.length; i++) {
        await createTestTradeExecution({
          userId: user.id,
          walletId: wallet.id,
          status: 'closed',
          pnl: pnls[i]!,
          openedAt: new Date(t0 + i * 60 * 60 * 1000),
          closedAt: new Date(t0 + i * 60 * 60 * 1000),
        });
      }

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.longestWinStreak).toBe(3);
      expect(result.longestLossStreak).toBe(2);
    });

    it('computes avgTradeDurationHours from openedAt → closedAt deltas', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
      const caller = createAuthenticatedCaller(user, session);

      const open1 = new Date(Date.now() - 4 * 60 * 60 * 1000);
      const close1 = new Date(open1.getTime() + 2 * 60 * 60 * 1000); // 2h
      const open2 = new Date(Date.now() - 8 * 60 * 60 * 1000);
      const close2 = new Date(open2.getTime() + 4 * 60 * 60 * 1000); // 4h

      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', pnl: '50', openedAt: open1, closedAt: close1 });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', pnl: '50', openedAt: open2, closedAt: close2 });

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.avgTradeDurationHours).toBeCloseTo(3, 1);
    });

    it('returns top symbols sorted by absolute netPnL', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
      const caller = createAuthenticatedCaller(user, session);
      const recent = new Date(Date.now() - 60 * 60 * 1000);

      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', symbol: 'BTCUSDT', pnl: '500', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', symbol: 'BTCUSDT', pnl: '100', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', symbol: 'ETHUSDT', pnl: '-300', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', symbol: 'SOLUSDT', pnl: '50', openedAt: recent, closedAt: recent });

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.bySymbol[0]!.symbol).toBe('BTCUSDT');
      expect(result.bySymbol[0]!.netPnL).toBeCloseTo(600, 1);
      expect(result.bySymbol[1]!.symbol).toBe('ETHUSDT');
      expect(result.bySymbol[1]!.netPnL).toBeCloseTo(-300, 1);
      expect(result.bySymbol[2]!.symbol).toBe('SOLUSDT');
    });

    it('reports best and worst trades with full context', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
      const caller = createAuthenticatedCaller(user, session);
      const recent = new Date(Date.now() - 60 * 60 * 1000);

      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', symbol: 'BTCUSDT', side: 'LONG', pnl: '500', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', symbol: 'ETHUSDT', side: 'SHORT', pnl: '-200', openedAt: recent, closedAt: recent });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed', symbol: 'SOLUSDT', side: 'LONG', pnl: '50', openedAt: recent, closedAt: recent });

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.bestTrade).not.toBeNull();
      expect(result.bestTrade!.symbol).toBe('BTCUSDT');
      expect(result.bestTrade!.side).toBe('LONG');
      expect(result.bestTrade!.pnl).toBeCloseTo(500, 1);

      expect(result.worstTrade).not.toBeNull();
      expect(result.worstTrade!.symbol).toBe('ETHUSDT');
      expect(result.worstTrade!.side).toBe('SHORT');
      expect(result.worstTrade!.pnl).toBeCloseTo(-200, 1);
    });

    it('returns null bestTrade/worstTrade when there are no winners/losers', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
      const caller = createAuthenticatedCaller(user, session);

      const result = await caller.analytics.getPerformance({ walletId: wallet.id, period: 'all' });

      expect(result.bestTrade).toBeNull();
      expect(result.worstTrade).toBeNull();
    });
  });

  describe('getPerformance — day-level metrics', () => {
    const insertDailyIncome = async (
      walletId: string,
      userId: string,
      day: Date,
      pnlAmount: string,
    ) => {
      const db = getTestDatabase();
      await db.insert(incomeEvents).values({
        walletId,
        userId,
        binanceTranId: Math.floor(Math.random() * 1_000_000_000),
        incomeType: 'REALIZED_PNL',
        amount: pnlAmount,
        asset: 'USDT',
        symbol: 'BTCUSDT',
        source: 'binance',
        incomeTime: day,
      });
    };

    it('counts winning / losing / breakeven days from income events', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
        createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
      });
      const caller = createAuthenticatedCaller(user, session);

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const day = (daysAgo: number) =>
        new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12);

      await insertDailyIncome(wallet.id, user.id, day(1), '50');
      await insertDailyIncome(wallet.id, user.id, day(2), '-30');
      await insertDailyIncome(wallet.id, user.id, day(3), '120');

      const result = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'week',
      });

      expect(result.winningDays).toBe(2);
      expect(result.losingDays).toBe(1);
      expect(result.breakevenDays).toBeGreaterThanOrEqual(3);
      expect(result.breakevenDays).toBeLessThanOrEqual(5);
    });

    it('computes day-level win rate as winningDays / totalDaysInRange', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
        createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
      });
      const caller = createAuthenticatedCaller(user, session);

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const day = (daysAgo: number) =>
        new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12);

      await insertDailyIncome(wallet.id, user.id, day(1), '50');
      await insertDailyIncome(wallet.id, user.id, day(3), '120');

      const result = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'week',
      });

      expect(result.dayWinRate).toBeGreaterThan(20);
      expect(result.dayWinRate).toBeLessThan(35);
      expect(result.winningDays).toBe(2);
    });

    it('counts calendar days from the start of the wallet, today included', async () => {
      const { user, session } = await createAuthenticatedUser();
      const FOUR_DAYS_AND_ONE_HOUR_MS = (4 * 24 + 1) * 60 * 60 * 1000;
      const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', createdAt: new Date(Date.now() - FOUR_DAYS_AND_ONE_HOUR_MS) });
      await insertDailyIncome(wallet.id, user.id, new Date(Date.now() - 60 * 1000), '50');
      const firstDay = Date.UTC(wallet.createdAt.getUTCFullYear(), wallet.createdAt.getUTCMonth(), wallet.createdAt.getUTCDate());
      const now = new Date();
      const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const calendarDays = (today - firstDay) / (24 * 60 * 60 * 1000) + 1;

      for (const period of ['month', 'all'] as const) {
        const result = await createAuthenticatedCaller(user, session).analytics.getPerformance({ walletId: wallet.id, period, tz: 'UTC' });
        expect(result.winningDays + result.losingDays + result.breakevenDays).toBe(calendarDays);
        expect(result.dayWinRate).toBeCloseTo(100 / calendarDays, 1);
      }
    });

    it('computes avgProfitPerDay as totalProfit / winningDays', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const day = (daysAgo: number) =>
        new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12);

      await insertDailyIncome(wallet.id, user.id, day(1), '100');
      await insertDailyIncome(wallet.id, user.id, day(2), '-50');
      await insertDailyIncome(wallet.id, user.id, day(3), '200');
      await insertDailyIncome(wallet.id, user.id, day(4), '-150');
      await insertDailyIncome(wallet.id, user.id, day(5), '300');

      const result = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'week',
      });

      expect(result.avgProfitPerDay).toBeCloseTo(200, 1);
      expect(result.avgLossPerDay).toBeCloseTo(100, 1);
    });

    it('returns zeros for day-level metrics on a wallet with no income events', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);

      const result = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'week',
      });

      expect(result.winningDays).toBe(0);
      expect(result.losingDays).toBe(0);
      expect(result.dayWinRate).toBe(0);
      expect(result.avgProfitPerDay).toBe(0);
      expect(result.avgLossPerDay).toBe(0);
    });

    it('combines REALIZED_PNL + COMMISSION + FUNDING_FEE into the day bucket', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await createTestWallet({
        userId: user.id,
        walletType: 'paper',
        initialBalance: '10000',
      });
      const caller = createAuthenticatedCaller(user, session);
      const db = getTestDatabase();

      const now = (() => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); return d; })();
      const dayAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);

      await db.insert(incomeEvents).values([
        { walletId: wallet.id, userId: user.id, binanceTranId: 9001, incomeType: 'REALIZED_PNL', amount: '10', asset: 'USDT', symbol: 'BTCUSDT', source: 'binance', incomeTime: dayAt },
        { walletId: wallet.id, userId: user.id, binanceTranId: 9002, incomeType: 'COMMISSION', amount: '-15', asset: 'USDT', symbol: 'BTCUSDT', source: 'binance', incomeTime: dayAt },
      ]);

      const result = await caller.analytics.getPerformance({
        walletId: wallet.id,
        period: 'week',
      });

      expect(result.losingDays).toBe(1);
      expect(result.winningDays).toBe(0);
    });
  });
});
