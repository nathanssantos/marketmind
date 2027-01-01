import { logger } from '../../logging/logger';

export const ENTRY_PLACEMENT_WAIT_MS = 60_000;

const placementsRunning = new Map<string, Promise<void>>();

export const runEntryPlacement = async (executionId: string, place: () => Promise<void>): Promise<void> => {
  const placement = place();
  const ended = placement.catch(() => undefined);
  placementsRunning.set(executionId, ended);
  try {
    await placement;
  } finally {
    if (placementsRunning.get(executionId) === ended) placementsRunning.delete(executionId);
  }
};

export const isEntryPlacementRunning = (executionId: string): boolean => placementsRunning.has(executionId);

const waitAtMostTheLimit = async (executionId: string, ended: Promise<void>): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waitedEnough = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      logger.warn({ executionId, waitedMs: ENTRY_PLACEMENT_WAIT_MS }, '[FuturesUserStream] Entry still placing its stop and target after the wait limit, resize goes on');
      resolve();
    }, ENTRY_PLACEMENT_WAIT_MS);
  });
  await Promise.race([ended, waitedEnough]);
  clearTimeout(timer);
};

export const waitForEntryPlacement = (executionId: string): Promise<void> | null => {
  const ended = placementsRunning.get(executionId);
  return ended ? waitAtMostTheLimit(executionId, ended) : null;
};
