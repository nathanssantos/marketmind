import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CHART_INITIAL_KLINES, TIME_MS } from '../../constants';
import { db } from '../../db';
import { pairMaintenanceLog } from '../../db/schema';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { prefetchKlines } from '../../services/klines/kline-prefetch';
import { protectedProcedure } from '../../trpc';
import { klineSeriesSchema } from './shared';

const MIN_COOLDOWN_MINUTES = 30;
const cooldownMsSchema = z.number().min(MIN_COOLDOWN_MINUTES * TIME_MS.MINUTE).max(TIME_MS.DAY);

export const maintenanceProcedures = {
  backfill: protectedProcedure
    .input(
      klineSeriesSchema.extend({
        periodsBack: z.number().min(1).default(CHART_INITIAL_KLINES),
      })
    )
    .mutation(async ({ input }) => {
      const { symbol, interval, marketType, periodsBack: targetCount } = input;
      const { success, downloaded, totalInDb, gaps, alreadyComplete } = await prefetchKlines({ symbol, interval, targetCount, marketType });
      return { success, downloaded, totalInDb, gaps, alreadyComplete };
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
        gapCheckMs: cooldownMsSchema,
        corruptionCheckMs: cooldownMsSchema,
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
