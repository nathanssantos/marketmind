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

export interface CooldownConfig {
  baseMinutes: number;
  volatilityMultiplier?: number;
  drawdownMultiplier?: number;
  lossStreakMultiplier?: number;
  maxMinutes?: number;
  minMinutes?: number;
}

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

export interface MarketConditions {
  volatilityLevel: 'low' | 'normal' | 'high' | 'extreme';
  drawdownPercent: number;
  consecutiveLosses: number;
  consecutiveWins: number;
}

const VOLATILITY_COOLDOWN_MULTIPLIERS: Record<string, number> = {
  low: 0.75,
  normal: 1.0,
  high: 1.5,
  extreme: 2.5,
};

const LOSS_STREAK_COOLDOWN_MULTIPLIERS: Record<number, number> = {
  0: 1.0,
  1: 1.0,
  2: 1.25,
  3: 1.5,
  4: 2.0,
  5: 3.0,
};

const DRAWDOWN_COOLDOWN_THRESHOLDS = [
  { threshold: 5, multiplier: 1.0 },
  { threshold: 10, multiplier: 1.5 },
  { threshold: 15, multiplier: 2.0 },
  { threshold: 20, multiplier: 3.0 },
  { threshold: 30, multiplier: 5.0 },
];

const LONGEST_LOSS_STREAK = 5;
const WIN_STREAK = { SHORT: 3, LONG: 5 } as const;
const WIN_DISCOUNT = { SHORT: 0.9, LONG: 0.8 } as const;
const DEFAULT_CLEANUP_MINUTES = 60;

export class CooldownService {
  calculateAdaptiveCooldown(
    config: CooldownConfig,
    conditions: MarketConditions
  ): { minutes: number; rationale: string } {
    const {
      baseMinutes,
      volatilityMultiplier = 1.0,
      drawdownMultiplier = 1.0,
      lossStreakMultiplier = 1.0,
      maxMinutes = 1440,
      minMinutes = 5,
    } = config;

    const volMultiplier = VOLATILITY_COOLDOWN_MULTIPLIERS[conditions.volatilityLevel] ?? 1.0;
    const volAdjustment = volMultiplier * volatilityMultiplier;

    let ddMultiplier = 1.0;
    for (const threshold of DRAWDOWN_COOLDOWN_THRESHOLDS) {
      if (conditions.drawdownPercent >= threshold.threshold) {
        ddMultiplier = threshold.multiplier;
      }
    }
    const ddAdjustment = ddMultiplier * drawdownMultiplier;

    const lossKey = Math.min(conditions.consecutiveLosses, LONGEST_LOSS_STREAK);
    const lossMultiplier = LOSS_STREAK_COOLDOWN_MULTIPLIERS[lossKey] ?? 1.0;
    const lossAdjustment = lossMultiplier * lossStreakMultiplier;

    let winDiscount = 1.0;
    if (conditions.consecutiveWins >= WIN_STREAK.SHORT) {
      winDiscount = WIN_DISCOUNT.SHORT;
    } else if (conditions.consecutiveWins >= WIN_STREAK.LONG) {
      winDiscount = WIN_DISCOUNT.LONG;
    }

    const totalMultiplier = volAdjustment * ddAdjustment * lossAdjustment * winDiscount;
    const calculatedMinutes = baseMinutes * totalMultiplier;
    const finalMinutes = Math.max(minMinutes, Math.min(maxMinutes, Math.round(calculatedMinutes)));

    const rationale = [
      `Base: ${baseMinutes}m`,
      `Vol: ${conditions.volatilityLevel} (×${volAdjustment.toFixed(2)})`,
      `DD: ${conditions.drawdownPercent.toFixed(1)}% (×${ddAdjustment.toFixed(2)})`,
      conditions.consecutiveLosses > 0 ? `Losses: ${conditions.consecutiveLosses} (×${lossAdjustment.toFixed(2)})` : null,
      conditions.consecutiveWins >= WIN_STREAK.SHORT ? `Wins: ${conditions.consecutiveWins} (×${winDiscount.toFixed(2)})` : null,
      `Final: ${finalMinutes}m`,
    ].filter(Boolean).join(' | ');

    return { minutes: finalMinutes, rationale };
  }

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
