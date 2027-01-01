import type { EmergencyStopProblem } from '@marketmind/types';
import { logger } from '../../logging/logger';
import { automaticEntriesInProgress } from './automatic-entry-claims';

const LONGEST_WAIT_FOR_ENTRIES_MS = 10_000;

export const waitForAutomaticEntries = async (walletId: string): Promise<EmergencyStopProblem[]> => {
  const entries = automaticEntriesInProgress(walletId);
  if (entries.length === 0) return [];

  const unfinished = new Set(entries.map(({ symbol }) => symbol));
  const allFinished = Promise.all(entries.map(async ({ symbol, finished }) => {
    await finished;
    unfinished.delete(symbol);
  }));
  let limit: NodeJS.Timeout | undefined;
  const ranOut = new Promise<void>((resolve) => {
    limit = setTimeout(resolve, LONGEST_WAIT_FOR_ENTRIES_MS);
  });
  await Promise.race([allFinished, ranOut]);
  clearTimeout(limit);

  if (unfinished.size > 0) logger.warn({ walletId, symbols: [...unfinished] }, '[EmergencyStop] Automatic entries still in progress after the wait');
  return [...unfinished].map((symbol) => ({ code: 'entryStillInProgress', params: { symbol } }));
};
