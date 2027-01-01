import { logger } from '../../logging/logger';

export const LONGEST_PROTECTION_TURN_MS = 20_000;

const lastTurns = new Map<string, Promise<void>>();

const endsOrReachesTheLimit = (executionId: string, work: Promise<unknown>): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => {
      logger.warn({ executionId, limitMs: LONGEST_PROTECTION_TURN_MS }, '[ProtectionTurn] A stop or target change takes too long, the next one goes ahead');
      resolve();
    }, LONGEST_PROTECTION_TURN_MS);
    const end = (): void => {
      clearTimeout(timer);
      resolve();
    };
    work.then(end, end);
  });

export const withProtectionTurn = <T>(executionId: string, work: () => Promise<T>): Promise<T> => {
  const previous = lastTurns.get(executionId) ?? Promise.resolve();
  const started = previous.then(() => {
    const running = work();
    return { running, ended: endsOrReachesTheLimit(executionId, running) };
  });
  const thisTurn = started.then(({ ended }) => ended);
  lastTurns.set(executionId, thisTurn);
  void thisTurn.then(() => {
    if (lastTurns.get(executionId) === thisTurn) lastTurns.delete(executionId);
  });
  return started.then(({ running }) => running);
};
