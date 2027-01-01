import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_ENABLED_SETUPS } from '../../constants';
import type { DatabaseType } from '../../db/client';
import { autoTradingConfig, type AutoTradingConfig } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { walletQueries } from '../../services/database/walletQueries';
import { applyFilterInputToUpdate } from '../../services/filters/filter-registry';
import { protectedProcedure, router } from '../../trpc';
import { applyConfigFieldsToUpdate } from '../../utils/config-field-registry';
import { generateEntityId } from '../../utils/id';
import { transformAutoTradingConfig } from '../../utils/profile-transformers';
import { notFound } from '../../utils/trpc-errors';
import { configChangesInput } from './config-input';
import { log } from './log';
import { readConfig, type ConfigOwner } from './own-config';

const createDefaultConfig = async (db: DatabaseType, owner: ConfigOwner): Promise<AutoTradingConfig | undefined> => {
  const id = generateEntityId();
  await db.insert(autoTradingConfig).values({
    ...owner,
    id,
    isEnabled: false,
    maxConcurrentPositions: 3,
    maxPositionSize: '10',
    dailyLossLimit: '5',
    enabledSetupTypes: JSON.stringify([...DEFAULT_ENABLED_SETUPS]),
    positionSizing: 'percentage',
    leverage: 1,
    marginType: 'CROSSED',
  });

  const [config] = await db.select().from(autoTradingConfig).where(eq(autoTradingConfig.id, id)).limit(1);
  return config;
};

export const autoTradingConfigRouter = router({
  getConfig: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
      })
    )
    .query(async ({ input, ctx }) => {
      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const owner = { walletId: input.walletId, userId: ctx.user.id };
      const config = await readConfig(ctx.db, owner) ?? await createDefaultConfig(ctx.db, owner);
      if (!config) throw new Error('Config not found');

      return transformAutoTradingConfig(config);
    }),

  updateConfig: protectedProcedure
    .input(configChangesInput)
    .mutation(async ({ input, ctx }) => {
      log('> updateConfig called', { walletId: input.walletId, isEnabled: input.isEnabled });

      const config = await readConfig(ctx.db, { walletId: input.walletId, userId: ctx.user.id });

      if (!config) {
        log('✗ Config not found for wallet', { walletId: input.walletId });
        throw notFound('Auto-trading config (please call get-config first)');
      }

      const updateData: Partial<typeof autoTradingConfig.$inferInsert> = {
        updatedAt: new Date(),
      };

      applyConfigFieldsToUpdate(input, updateData);
      applyFilterInputToUpdate(input, updateData);

      await ctx.db
        .update(autoTradingConfig)
        .set(updateData)
        .where(eq(autoTradingConfig.id, config.id));

      autoTradingScheduler.invalidateConfigCache(input.walletId);

      if (input.isEnabled !== undefined) {
        log(input.isEnabled ? '✓ Auto-trading ENABLED' : '✗ Auto-trading DISABLED', {
          walletId: input.walletId,
          enabledSetupTypes: input.enabledSetupTypes,
        });
      }

      return { success: true };
    }),
});
