import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { pairMaintenanceLog } from '../../db/schema';
import type { ActivePair } from './types';

type MaintenanceLog = typeof pairMaintenanceLog.$inferSelect;

export const findMaintenanceLog = ({ symbol, interval, marketType }: ActivePair): Promise<MaintenanceLog | undefined> =>
  db.query.pairMaintenanceLog.findFirst({
    where: and(
      eq(pairMaintenanceLog.symbol, symbol),
      eq(pairMaintenanceLog.interval, interval),
      eq(pairMaintenanceLog.marketType, marketType)
    ),
  });

const hasCooledDown = (lastCheck: Date | null | undefined, cooldownMs: number): boolean =>
  !lastCheck || Date.now() - lastCheck.getTime() >= cooldownMs;

export const shouldCheckGaps = async (pair: ActivePair, cooldownMs: number): Promise<boolean> =>
  hasCooledDown((await findMaintenanceLog(pair))?.lastGapCheck, cooldownMs);

export const shouldCheckCorruption = async (pair: ActivePair, cooldownMs: number): Promise<boolean> =>
  hasCooledDown((await findMaintenanceLog(pair))?.lastCorruptionCheck, cooldownMs);

const saveMaintenanceLog = async (
  { symbol, interval, marketType }: ActivePair,
  changes: Partial<Pick<MaintenanceLog, 'earliestKlineDate' | 'lastGapCheck' | 'lastCorruptionCheck' | 'gapsFound' | 'corruptedFixed'>>,
): Promise<void> => {
  const changesNow = { ...changes, updatedAt: new Date() };
  await db
    .insert(pairMaintenanceLog)
    .values({ symbol, interval, marketType, ...changesNow })
    .onConflictDoUpdate({
      target: [pairMaintenanceLog.symbol, pairMaintenanceLog.interval, pairMaintenanceLog.marketType],
      set: changesNow,
    });
};

export const recordGapCheck = (pair: ActivePair, gapsFound: number): Promise<void> =>
  saveMaintenanceLog(pair, { lastGapCheck: new Date(), gapsFound });

export const recordCorruptionCheck = (pair: ActivePair, corruptedFixed: number): Promise<void> =>
  saveMaintenanceLog(pair, { lastCorruptionCheck: new Date(), corruptedFixed });

export const recordEarliestKline = (pair: ActivePair, earliestKlineDate: Date): Promise<void> =>
  saveMaintenanceLog(pair, { earliestKlineDate });
