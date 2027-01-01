import { eq } from 'drizzle-orm';
import type { WatcherConfig } from '@marketmind/types';
import { db } from '../../db';
import { activeWatchers, tradingProfiles, type AutoTradingConfig } from '../../db/schema';
import { parseEnabledSetupTypes } from '../../utils/profile-transformers';
import { applyProfileOverrides } from '../auto-trading/profile-applicator';

export const loadWatchers = async (config: AutoTradingConfig): Promise<WatcherConfig[]> => {
  const rows = await db.select().from(activeWatchers).where(eq(activeWatchers.walletId, config.walletId));

  return Promise.all(rows.map(async ({ symbol, interval, marketType, profileId }) => {
    const [profile] = profileId
      ? await db.select().from(tradingProfiles).where(eq(tradingProfiles.id, profileId)).limit(1)
      : [];
    const { enabledSetupTypes } = applyProfileOverrides(config, profile);
    return { symbol, interval, marketType, setupTypes: parseEnabledSetupTypes(enabledSetupTypes), profileId: profileId ?? undefined };
  }));
};
