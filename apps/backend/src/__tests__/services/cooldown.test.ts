import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CooldownService } from '../../services/auto-trading/cooldown';
import { setupTestDatabase, teardownTestDatabase, cleanupTables, getTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet } from '../helpers/test-fixtures';
import { tradeCooldowns, tradeExecutions } from '../../db/schema';
import { and, eq } from 'drizzle-orm';

describe('CooldownService', () => {
  let cooldownService: CooldownService;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    cooldownService = new CooldownService();
  });

  describe('setCooldown', () => {
    it('should create a new cooldown entry', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });

      const cooldown = await cooldownService.setCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id, executionId: 'exec-123', cooldownMinutes: 60, reason: 'Test cooldown' });

      expect(cooldown).toBeDefined();
      expect(cooldown.strategyId).toBe('strategy-1');
      expect(cooldown.symbol).toBe('BTCUSDT');
      expect(cooldown.interval).toBe('1h');
      expect(cooldown.walletId).toBe(wallet.id);
      expect(cooldown.lastExecutionId).toBe('exec-123');
      expect(cooldown.cooldownMinutes).toBe(60);
      expect(cooldown.reason).toBe('Test cooldown');
    });

    it('should update existing cooldown entry', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });

      await cooldownService.setCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id, executionId: 'exec-123', cooldownMinutes: 30, reason: 'Initial cooldown' });

      const updated = await cooldownService.setCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id, executionId: 'exec-456', cooldownMinutes: 90, reason: 'Updated cooldown' });

      expect(updated.lastExecutionId).toBe('exec-456');
      expect(updated.cooldownMinutes).toBe(90);
      expect(updated.reason).toBe('Updated cooldown');

      const db = getTestDatabase();
      const all = await db
        .select()
        .from(tradeCooldowns)
        .where(
          and(
            eq(tradeCooldowns.strategyId, 'strategy-1'),
            eq(tradeCooldowns.symbol, 'BTCUSDT')
          )
        );
      expect(all).toHaveLength(1);
    });

    it('ends after the candles of the setting, counted from the close of the current one', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });

      const cooldown = await cooldownService.setCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id, executionId: 'exec-123', cooldownMinutes: 90 });

      const hour = 60 * 60 * 1000;
      const candle = Math.floor(cooldown.lastExecutionAt.getTime() / hour);
      expect(cooldown.cooldownUntil.getTime()).toBe((candle + 3) * hour);
    });
  });

  describe('checkCooldown', () => {
    it('should return not in cooldown when no cooldown exists', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });

      const result = await cooldownService.checkCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id });

      expect(result.inCooldown).toBe(false);
      expect(result.cooldownUntil).toBeUndefined();
    });

    it('should return in cooldown when cooldown is active', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });

      await cooldownService.setCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id, executionId: 'exec-123', cooldownMinutes: 60, reason: 'Active cooldown' });

      const result = await cooldownService.checkCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id });

      expect(result.inCooldown).toBe(true);
      expect(result.cooldownUntil).toBeDefined();
      expect(result.reason).toBe('Active cooldown');
    });

    it('should return not in cooldown and delete expired cooldown', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });

      const db = getTestDatabase();
      await db.insert(tradeCooldowns).values({
        strategyId: 'strategy-1',
        symbol: 'BTCUSDT',
        interval: '1h',
        walletId: wallet.id,
        lastExecutionId: 'exec-123',
        lastExecutionAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        cooldownUntil: new Date(Date.now() - 60 * 60 * 1000),
        cooldownMinutes: 60,
      });

      const result = await cooldownService.checkCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet.id });

      expect(result.inCooldown).toBe(false);

      const remaining = await db
        .select()
        .from(tradeCooldowns)
        .where(eq(tradeCooldowns.strategyId, 'strategy-1'));
      expect(remaining).toHaveLength(0);
    });

    it('should check correct symbol/interval/wallet combination', async () => {
      const { user } = await createTestUser();
      const wallet1 = await createTestWallet({ userId: user.id, name: 'Wallet 1' });
      const wallet2 = await createTestWallet({ userId: user.id, name: 'Wallet 2' });

      await cooldownService.setCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet1.id, executionId: 'exec-123', cooldownMinutes: 60 });

      const result1 = await cooldownService.checkCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet1.id });
      expect(result1.inCooldown).toBe(true);

      const result2 = await cooldownService.checkCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h', walletId: wallet2.id });
      expect(result2.inCooldown).toBe(false);

      const result3 = await cooldownService.checkCooldown({ strategyId: 'strategy-1', symbol: 'ETHUSDT', interval: '1h', walletId: wallet1.id });
      expect(result3.inCooldown).toBe(false);

      const result4 = await cooldownService.checkCooldown({ strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '4h', walletId: wallet1.id });
      expect(result4.inCooldown).toBe(false);

      const result5 = await cooldownService.checkCooldown({ strategyId: 'strategy-2', symbol: 'BTCUSDT', interval: '1h', walletId: wallet1.id });
      expect(result5.inCooldown).toBe(false);
    });
  });

  describe('after a trade closes', () => {
    const NOW = new Date('2026-05-06T12:00:01Z');
    const KEY = { strategyId: 'strategy-1', symbol: 'BTCUSDT', interval: '1h' };

    beforeEach(() => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const tradeOf = async (overrides: Partial<typeof tradeExecutions.$inferInsert>): Promise<string> => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });
      await getTestDatabase().insert(tradeExecutions).values({
        id: 'trade', userId: user.id, walletId: wallet.id, setupType: KEY.strategyId, symbol: KEY.symbol, side: 'LONG', entryInterval: KEY.interval,
        entryPrice: '100', quantity: '1', status: 'closed', openedAt: new Date('2026-05-01T00:00:00Z'), ...overrides,
      });
      return wallet.id;
    };

    it.each([
      ['2026-05-06T11:30:00Z', undefined, undefined],
      ['2026-05-06T11:30:00Z', 60, new Date('2026-05-06T13:00:00Z')],
      ['2026-05-06T10:59:00Z', 60, undefined],
      ['2026-05-06T10:59:00Z', 120, new Date('2026-05-06T13:00:00Z')],
    ])('counts candles from the close at %s with a setting of %s minutes', async (closedAt, cooldownMinutes, cooldownUntil) => {
      const walletId = await tradeOf({ closedAt: new Date(closedAt) });

      const check = await cooldownService.checkCooldown({ ...KEY, walletId }, { cooldownMinutes });

      expect(check).toEqual(cooldownUntil ? { inCooldown: true, cooldownUntil, reason: 'Trade closed' } : { inCooldown: false });
    });

    it.each([
      ['the trade is still open', { status: 'open' as const }, {}],
      ['the trade is of another timeframe', { entryInterval: '4h', closedAt: NOW }, {}],
      ['the trade is of another strategy', { setupType: 'strategy-2', closedAt: NOW }, {}],
      ['the profile turns the cooldown off', { closedAt: new Date('2026-05-06T11:59:00Z') }, { useCooldown: false, cooldownMinutes: 60 }],
    ])('is not active when %s', async (_label, trade, settings) => {
      const walletId = await tradeOf(trade);

      expect(await cooldownService.checkCooldown({ ...KEY, walletId }, settings)).toEqual({ inCooldown: false });
    });

    it('keeps the cooldown of a failed entry when the profile turns the cooldown off', async () => {
      const walletId = await tradeOf({ status: 'open' });
      await cooldownService.setCooldown({ ...KEY, walletId, executionId: 'failed', reason: 'Entry failed' });

      expect((await cooldownService.checkCooldown({ ...KEY, walletId }, { useCooldown: false })).inCooldown).toBe(true);
    });
  });

  describe('cleanupExpired', () => {
    it('should delete expired cooldowns', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });
      const db = getTestDatabase();

      await db.insert(tradeCooldowns).values([
        {
          strategyId: 'expired-1',
          symbol: 'BTCUSDT',
          interval: '1h',
          walletId: wallet.id,
          lastExecutionId: 'exec-1',
          lastExecutionAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
          cooldownUntil: new Date(Date.now() - 60 * 60 * 1000),
          cooldownMinutes: 60,
        },
        {
          strategyId: 'expired-2',
          symbol: 'ETHUSDT',
          interval: '1h',
          walletId: wallet.id,
          lastExecutionId: 'exec-2',
          lastExecutionAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
          cooldownUntil: new Date(Date.now() - 2 * 60 * 60 * 1000),
          cooldownMinutes: 60,
        },
        {
          strategyId: 'active-1',
          symbol: 'XRPUSDT',
          interval: '1h',
          walletId: wallet.id,
          lastExecutionId: 'exec-3',
          lastExecutionAt: new Date(),
          cooldownUntil: new Date(Date.now() + 60 * 60 * 1000),
          cooldownMinutes: 60,
        },
      ]);

      const count = await cooldownService.cleanupExpired();

      expect(count).toBe(2);

      const remaining = await db.select().from(tradeCooldowns);
      expect(remaining).toHaveLength(1);
      expect(remaining[0]!.strategyId).toBe('active-1');
    });

    it('should return 0 when no expired cooldowns exist', async () => {
      const count = await cooldownService.cleanupExpired();
      expect(count).toBe(0);
    });
  });
});
