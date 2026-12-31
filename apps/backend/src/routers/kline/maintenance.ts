import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db';
import { pairMaintenanceLog } from '../../db/schema';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { prefetchKlines } from '../../services/klines/kline-prefetch';
import { protectedProcedure } from '../../trpc';
import { intervalSchema, marketTypeSchema } from './shared';
import { CHART_INITIAL_KLINES } from '../../constants';

export const maintenanceProcedures = {
  backfill: protectedProcedure
    .input(
      z.object({
        symbol: z.string(),
        interval: intervalSchema,
        marketType: marketTypeSchema,
        periodsBack: z.number().min(1).default(CHART_INITIAL_KLINES),
      })
    )
    .mutation(async ({ input }) => {
      const marketType = input.marketType;

      const result = await prefetchKlines({
        symbol: input.symbol,
        interval: input.interval,
        targetCount: input.periodsBack,
        marketType,
      });

      return {
        success: result.success,
        downloaded: result.downloaded,
        totalInDb: result.totalInDb,
        gaps: result.gaps,
        alreadyComplete: result.alreadyComplete,
      };
    }),

  repairAll: protectedProcedure
    .mutation(async () => {
      const maintenance = getKlineMaintenance();
      return maintenance.repairAll();
    }),

  getMaintenanceStatus: protectedProcedure
    .query(async () => {
      const maintenance = getKlineMaintenance();
      return maintenance.getStatusEntries();
    }),

  getCooldowns: protectedProcedure
    .query(() => {
      return getKlineMaintenance().getCooldowns();
    }),

  setCooldowns: protectedProcedure
    .input(
      z.object({
        gapCheckMs: z.number().min(30 * 60 * 1000).max(24 * 60 * 60 * 1000),
        corruptionCheckMs: z.number().min(30 * 60 * 1000).max(24 * 60 * 60 * 1000),
      })
    )
    .mutation(({ input }) => {
      getKlineMaintenance().setCooldowns(input.gapCheckMs, input.corruptionCheckMs);
      return { success: true };
    }),

  setPeriodicEnabled: protectedProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ input }) => {
      const maintenance = getKlineMaintenance();
      if (input.enabled) {
        await maintenance.start({ skipStartupSync: true });
      } else {
        maintenance.stop();
      }
      return { success: true, enabled: input.enabled };
    }),

  isPeriodicEnabled: protectedProcedure.query(() => {
    return { enabled: getKlineMaintenance().isPeriodicScheduled() };
  }),

  getDbSize: protectedProcedure.query(async () => {
    const result = await db.execute(
      sql`SELECT pg_total_relation_size('klines') as bytes`
    );
    const bytes = Number((result.rows[0] as { bytes: string }).bytes);
    return { bytes };
  }),

  clearKlines: protectedProcedure.mutation(async () => {
    await db.execute(sql`TRUNCATE TABLE klines`);
    await db.delete(pairMaintenanceLog);
    return { success: true };
  }),
};
