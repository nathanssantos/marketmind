import { cooldownEndsAt, entryRetryCooldownEndsAt, isCoolingDown } from '@marketmind/risk';
import { TIME_MS, TRADING_DEFAULTS, type TimeInterval } from '@marketmind/types';
import { and, desc, eq, isNotNull, lt } from 'drizzle-orm';
import { db } from '../../db';
import type { TradeCooldown } from '../../db/schema';
import { tradeCooldowns, tradeExecutions } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { firstRowOf } from '../../utils/first-row';
import { logger } from '../../logging/logger';
import type { CooldownSettings } from './profile-applicator';

export interface CooldownKey {
  strategyId: string;
  symbol: string;
  interval: string;
  walletId: string;
}

export interface CooldownCheck {
  inCooldown: boolean;
  cooldownUntil?: Date;
  reason?: string;
}

export interface NewCooldown extends CooldownKey {
  executionId: string;
  cooldownMinutes?: number;
  reason?: string;
}

const DEFAULT_CLEANUP_MINUTES = 60;

export class CooldownService {
  async setCooldown({
    strategyId,
    symbol,
    interval,
    walletId,
    executionId,
    cooldownMinutes = TRADING_DEFAULTS.COOLDOWN_MINUTES,
    reason,
  }: NewCooldown): Promise<TradeCooldown> {
    const now = new Date();
    const cooldownUntil = new Date(entryRetryCooldownEndsAt({ startedAt: now.getTime(), interval: interval as TimeInterval, cooldownMinutes }));

    const existing = await db.query.tradeCooldowns.findFirst({
      where: and(
        eq(tradeCooldowns.strategyId, strategyId),
        eq(tradeCooldowns.symbol, symbol),
        eq(tradeCooldowns.interval, interval),
        eq(tradeCooldowns.walletId, walletId)
      ),
    });

    if (existing) {
      const updatedRows = await db
        .update(tradeCooldowns)
        .set({
          lastExecutionId: executionId,
          lastExecutionAt: now,
          cooldownUntil,
          cooldownMinutes,
          reason,
        })
        .where(eq(tradeCooldowns.id, existing.id))
        .returning();

      return firstRowOf(updatedRows);
    }

    const createdRows = await db
      .insert(tradeCooldowns)
      .values({
        strategyId,
        symbol,
        interval,
        walletId,
        lastExecutionId: executionId,
        lastExecutionAt: now,
        cooldownUntil,
        cooldownMinutes,
        reason,
      })
      .returning();

    return firstRowOf(createdRows);
  }

  async checkCooldown(key: CooldownKey, { useCooldown, cooldownMinutes }: CooldownSettings = {}): Promise<CooldownCheck> {
    try {
      const failedEntry = await this.checkStoredCooldown(key);
      if (failedEntry.inCooldown || useCooldown === false) return failedEntry;
      return await this.checkLastClosedTrade(key, cooldownMinutes);
    } catch (error) {
      logger.error({ ...key, error: serializeError(error) }, 'Failed to check cooldown');
      return { inCooldown: true, reason: 'Cooldown could not be read' };
    }
  }

  private async checkStoredCooldown({ strategyId, symbol, interval, walletId }: CooldownKey): Promise<CooldownCheck> {
    const cooldown = await db.query.tradeCooldowns.findFirst({
      where: and(
        eq(tradeCooldowns.strategyId, strategyId),
        eq(tradeCooldowns.symbol, symbol),
        eq(tradeCooldowns.interval, interval),
        eq(tradeCooldowns.walletId, walletId)
      ),
    });
    if (!cooldown) return { inCooldown: false };

    if (new Date() < cooldown.cooldownUntil) {
      return { inCooldown: true, cooldownUntil: cooldown.cooldownUntil, reason: cooldown.reason ?? undefined };
    }

    await db.delete(tradeCooldowns).where(eq(tradeCooldowns.id, cooldown.id));
    return { inCooldown: false };
  }

  private async checkLastClosedTrade(
    { strategyId, symbol, interval, walletId }: CooldownKey,
    cooldownMinutes: CooldownSettings['cooldownMinutes']
  ): Promise<CooldownCheck> {
    const [lastClosed] = await db
      .select({ closedAt: tradeExecutions.closedAt })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.setupType, strategyId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.entryInterval, interval),
          eq(tradeExecutions.status, 'closed'),
          isNotNull(tradeExecutions.closedAt)
        )
      )
      .orderBy(desc(tradeExecutions.closedAt))
      .limit(1);
    if (!lastClosed?.closedAt) return { inCooldown: false };

    const cooldown = { startedAt: lastClosed.closedAt.getTime(), interval: interval as TimeInterval, cooldownMinutes };
    if (!isCoolingDown({ ...cooldown, now: Date.now() })) return { inCooldown: false };
    return { inCooldown: true, cooldownUntil: new Date(cooldownEndsAt(cooldown)), reason: 'Trade closed' };
  }

  async cleanupExpired(): Promise<number> {
    try {
      const now = new Date();
      const deleted = await db
        .delete(tradeCooldowns)
        .where(lt(tradeCooldowns.cooldownUntil, now));

      const count = deleted.rowCount ?? 0;
      
      if (count > 0) {
        logger.info({ count }, 'Cleaned up expired cooldowns');
      }

      return count;
    } catch (error) {
      logger.error({
        error: serializeError(error),
      }, 'Failed to cleanup expired cooldowns');
      return 0;
    }
  }

  startCleanupScheduler(intervalMinutes = DEFAULT_CLEANUP_MINUTES): ReturnType<typeof setInterval> {
    const cleanup = (): void => {
      void this.cleanupExpired();
    };

    void this.cleanupExpired();

    return setInterval(cleanup, intervalMinutes * TIME_MS.MINUTE);
  }
}

export const cooldownService = new CooldownService();
