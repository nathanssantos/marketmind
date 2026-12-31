import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { activeWatchers, tradingProfiles } from '../db/schema';
import { autoTradingScheduler } from '../services/auto-trading/auto-trading-scheduler';
import { protectedProcedure, router } from '../trpc';
import { notFound } from '../utils/trpc-errors';
import type { NewTradingProfileRow } from '../db/schema';
import { generateEntityId } from '../utils/id';
import {
  transformTradingProfile,
  stringifyConfluenceConditions,
  stringifyEnabledSetupTypes,
} from '../utils/profile-transformers';
import { applyProfileFieldsToUpdate } from '../utils/config-field-registry';
import { materializeDefaultConfluence, reconcileUserProfilesConfluence } from '../services/account/user-indicators';
import { tradingProfileQueries } from '../services/database/tradingProfileQueries';
import { confluenceConditionSchema } from '@marketmind/trading-core';
import { FIB_LEVELS } from '@marketmind/types';
import { DEFAULT_ENABLED_SETUPS } from '../constants';

const SMALLEST_PERCENT = 0.1;
const RISK_PER_STOP_PERCENT_MAX = 50;
const MINUTES_PER_DAY = 1440;
const FIBONACCI_ENTRY_PROGRESS_PERCENT_MAX = 200;
const OBV_LOOKBACK_BARS_MAX = 50;
const DESCRIPTION_LENGTH_MAX = 500;
const CHOPPINESS_HIGH = { MIN: 30, MAX: 80 } as const;
const CHOPPINESS_LOW = { MIN: 20, MAX: 60 } as const;

const fibLevelSchema = z.enum(FIB_LEVELS);

const profileConfigFields = {
  tradingMode: z.enum(['auto', 'semi_assisted']).optional().nullable(),
  directionMode: z.enum(['auto', 'long_only', 'short_only']).optional().nullable(),
  positionSizePercent: z.number().min(SMALLEST_PERCENT).max(100).optional().nullable(),
  useTrendFilter: z.boolean().optional().nullable(),
  useAdxFilter: z.boolean().optional().nullable(),
  useChoppinessFilter: z.boolean().optional().nullable(),
  useVwapFilter: z.boolean().optional().nullable(),
  useStochasticFilter: z.boolean().optional().nullable(),
  useStochasticRecoveryFilter: z.boolean().optional().nullable(),
  useMomentumTimingFilter: z.boolean().optional().nullable(),
  useBtcCorrelationFilter: z.boolean().optional().nullable(),
  useVolumeFilter: z.boolean().optional().nullable(),
  useDirectionFilter: z.boolean().optional().nullable(),
  useSuperTrendFilter: z.boolean().optional().nullable(),
  useMarketRegimeFilter: z.boolean().optional().nullable(),
  useBollingerSqueezeFilter: z.boolean().optional().nullable(),
  useMtfFilter: z.boolean().optional().nullable(),
  useStochasticHtfFilter: z.boolean().optional().nullable(),
  useStochasticRecoveryHtfFilter: z.boolean().optional().nullable(),
  useFundingFilter: z.boolean().optional().nullable(),
  useFvgFilter: z.boolean().optional().nullable(),
  useConfluenceScoring: z.boolean().optional().nullable(),
  confluenceMinScore: z.number().min(0).max(100).optional().nullable(),
  useCooldown: z.boolean().optional().nullable(),
  cooldownMinutes: z.number().min(1).max(MINUTES_PER_DAY).optional().nullable(),
  fibonacciTargetLevelLong: fibLevelSchema.optional().nullable(),
  fibonacciTargetLevelShort: fibLevelSchema.optional().nullable(),
  fibonacciSwingRange: z.enum(['nearest', 'extended']).optional().nullable(),
  maxFibonacciEntryProgressPercentLong: z.number().min(0).max(FIBONACCI_ENTRY_PROGRESS_PERCENT_MAX).optional().nullable(),
  maxFibonacciEntryProgressPercentShort: z.number().min(0).max(FIBONACCI_ENTRY_PROGRESS_PERCENT_MAX).optional().nullable(),
  initialStopMode: z.enum(['fibo_target', 'nearest_swing']).optional().nullable(),
  tpCalculationMode: z.enum(['default', 'fibonacci']).optional().nullable(),
  minRiskRewardRatioLong: z.number().min(0).max(10).optional().nullable(),
  minRiskRewardRatioShort: z.number().min(0).max(10).optional().nullable(),
  trailingStopEnabled: z.boolean().optional().nullable(),
  trailingStopMode: z.enum(['local', 'binance']).optional().nullable(),
  trailingActivationPercentLong: z.number().min(0).max(10).optional().nullable(),
  trailingActivationPercentShort: z.number().min(0).max(10).optional().nullable(),
  trailingDistancePercentLong: z.number().min(0).max(10).optional().nullable(),
  trailingDistancePercentShort: z.number().min(0).max(10).optional().nullable(),
  trailingDistanceMode: z.enum(['auto', 'fixed']).optional().nullable(),
  trailingStopOffsetPercent: z.number().min(0).max(1).optional().nullable(),
  trailingActivationModeLong: z.enum(['auto', 'manual']).optional().nullable(),
  trailingActivationModeShort: z.enum(['auto', 'manual']).optional().nullable(),
  useAdaptiveTrailing: z.boolean().optional().nullable(),
  maxDrawdownEnabled: z.boolean().optional().nullable(),
  maxDrawdownPercent: z.number().min(1).max(100).optional().nullable(),
  dailyLossLimit: z.number().min(SMALLEST_PERCENT).max(100).optional().nullable(),
  maxRiskPerStopEnabled: z.boolean().optional().nullable(),
  maxRiskPerStopPercent: z.number().min(SMALLEST_PERCENT).max(RISK_PER_STOP_PERCENT_MAX).optional().nullable(),
  choppinessThresholdHigh: z.number().min(CHOPPINESS_HIGH.MIN).max(CHOPPINESS_HIGH.MAX).optional().nullable(),
  choppinessThresholdLow: z.number().min(CHOPPINESS_LOW.MIN).max(CHOPPINESS_LOW.MAX).optional().nullable(),
  volumeFilterObvLookbackLong: z.number().min(1).max(OBV_LOOKBACK_BARS_MAX).optional().nullable(),
  volumeFilterObvLookbackShort: z.number().min(1).max(OBV_LOOKBACK_BARS_MAX).optional().nullable(),
  useObvCheckLong: z.boolean().optional().nullable(),
  useObvCheckShort: z.boolean().optional().nullable(),
};

const createProfileSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(DESCRIPTION_LENGTH_MAX).optional(),
  enabledSetupTypes: z.array(z.string()).optional(),
  maxPositionSize: z.number().min(1).max(100).optional(),
  maxConcurrentPositions: z.number().min(1).max(10).optional(),
  isDefault: z.boolean().optional(),
  ...profileConfigFields,
});

const updateProfileSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(DESCRIPTION_LENGTH_MAX).nullable().optional(),
  enabledSetupTypes: z.array(z.string()).min(1).optional(),
  maxPositionSize: z.number().min(1).max(100).nullable().optional(),
  maxConcurrentPositions: z.number().min(1).max(10).nullable().optional(),
  isDefault: z.boolean().optional(),
  ...profileConfigFields,
});

const importFromBacktestSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(DESCRIPTION_LENGTH_MAX).optional(),
  enabledSetupTypes: z.array(z.string()).min(1),
  ...profileConfigFields,
});

export const tradingProfilesRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    await reconcileUserProfilesConfluence(ctx.user.id);
    const profiles = await tradingProfileQueries.listByUser(ctx.user.id);
    return profiles.map(transformTradingProfile);
  }),

  getDefaultConfluenceTemplate: protectedProcedure.query(async ({ ctx }) => {
    return materializeDefaultConfluence(ctx.user.id);
  }),

  create: protectedProcedure.input(createProfileSchema).mutation(async ({ ctx, input }) => {
    const id = generateEntityId();

    if (input.isDefault) {
      await db
        .update(tradingProfiles)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(and(eq(tradingProfiles.userId, ctx.user.id), eq(tradingProfiles.isDefault, true)));
    }

    const defaultConfluence = await materializeDefaultConfluence(ctx.user.id);
    const existingCount = (await tradingProfileQueries.listByUser(ctx.user.id)).length;
    const profileName = input.name?.trim() ?? `Profile ${existingCount + 1}`;
    const profileSetups = input.enabledSetupTypes && input.enabledSetupTypes.length > 0
      ? input.enabledSetupTypes
      : [...DEFAULT_ENABLED_SETUPS];

    const values: NewTradingProfileRow = {
      id,
      userId: ctx.user.id,
      name: profileName,
      description: input.description ?? null,
      enabledSetupTypes: stringifyEnabledSetupTypes(profileSetups),
      maxPositionSize: input.maxPositionSize?.toString() ?? null,
      maxConcurrentPositions: input.maxConcurrentPositions ?? null,
      isDefault: input.isDefault ?? false,
      confluenceConditions: stringifyConfluenceConditions(defaultConfluence),
    };

    const configFieldKeys = Object.keys(profileConfigFields) as (keyof typeof profileConfigFields)[];
    for (const key of configFieldKeys) {
      const val = (input as Record<string, unknown>)[key];
      if (val !== undefined) {
        (values as Record<string, unknown>)[key] = val;
      }
    }

    await db.insert(tradingProfiles).values(values);

    const profile = await tradingProfileQueries.getById(id);
    return transformTradingProfile(profile);
  }),

  update: protectedProcedure.input(updateProfileSchema).mutation(async ({ ctx, input }) => {
    await tradingProfileQueries.getByIdAndUser(input.id, ctx.user.id);

    if (input.isDefault) {
      await db
        .update(tradingProfiles)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(and(eq(tradingProfiles.userId, ctx.user.id), eq(tradingProfiles.isDefault, true)));
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    applyProfileFieldsToUpdate(input, updateData);

    await db.update(tradingProfiles).set(updateData).where(eq(tradingProfiles.id, input.id));

    const profile = await tradingProfileQueries.getByIdAndUser(input.id, ctx.user.id);
    return transformTradingProfile(profile);
  }),

  updateConfluence: protectedProcedure
    .input(z.object({ id: z.string(), confluenceConditions: z.array(confluenceConditionSchema) }))
    .mutation(async ({ ctx, input }) => {
      await tradingProfileQueries.getByIdAndUser(input.id, ctx.user.id);

      await db
        .update(tradingProfiles)
        .set({
          confluenceConditions: stringifyConfluenceConditions(input.confluenceConditions),
          updatedAt: new Date(),
        })
        .where(eq(tradingProfiles.id, input.id));

      const profile = await tradingProfileQueries.getByIdAndUser(input.id, ctx.user.id);
      return transformTradingProfile(profile);
    }),

  delete: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await tradingProfileQueries.getByIdAndUser(input.id, ctx.user.id);
    await db.delete(tradingProfiles).where(eq(tradingProfiles.id, input.id));
    autoTradingScheduler.forgetProfile(input.id);
    return { success: true };
  }),

  duplicate: protectedProcedure
    .input(z.object({ id: z.string(), newName: z.string().min(1).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const existing = await tradingProfileQueries.getByIdAndUser(input.id, ctx.user.id);

      const id = generateEntityId();
      const { id: _existingId, userId: _userId, createdAt: _created, updatedAt: _updated, ...fieldsToClone } = existing;

      await db.insert(tradingProfiles).values({
        ...fieldsToClone,
        id,
        userId: ctx.user.id,
        name: input.newName,
        isDefault: false,
      });

      const profile = await tradingProfileQueries.getById(id);
      return transformTradingProfile(profile);
    }),

  importFromBacktest: protectedProcedure
    .input(importFromBacktestSchema)
    .mutation(async ({ ctx, input }) => {
      const id = generateEntityId();
      const defaultConfluence = await materializeDefaultConfluence(ctx.user.id);

      const values: NewTradingProfileRow = {
        id,
        userId: ctx.user.id,
        name: input.name,
        description: input.description ?? null,
        enabledSetupTypes: stringifyEnabledSetupTypes(input.enabledSetupTypes),
        isDefault: false,
        confluenceConditions: stringifyConfluenceConditions(defaultConfluence),
      };

      const configFieldKeys = Object.keys(profileConfigFields) as (keyof typeof profileConfigFields)[];
      for (const key of configFieldKeys) {
        const val = (input as Record<string, unknown>)[key];
        if (val !== undefined) {
          (values as Record<string, unknown>)[key] = val;
        }
      }

      await db.insert(tradingProfiles).values(values);

      const profile = await tradingProfileQueries.getById(id);
      return transformTradingProfile(profile);
    }),

  assignToWatcher: protectedProcedure
    .input(z.object({ watcherId: z.string(), profileId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const [watcher] = await db
        .select()
        .from(activeWatchers)
        .where(and(eq(activeWatchers.id, input.watcherId), eq(activeWatchers.userId, ctx.user.id)))
        .limit(1);

      if (!watcher) throw notFound('Watcher');

      const profile = input.profileId ? await tradingProfileQueries.getByIdAndUser(input.profileId, ctx.user.id) : null;

      await db
        .update(activeWatchers)
        .set({ profileId: input.profileId })
        .where(eq(activeWatchers.id, input.watcherId));
      autoTradingScheduler.setWatcherProfile({ watcherId: input.watcherId, profile });

      return { success: true };
    }),
});
