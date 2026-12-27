import type { SleepRecorder, TimeSpan } from './sleepRecorder';

const CLOCK_TOLERANCE_MS = 5_000;
const LONGEST_SYNC_AFTER_RECONNECT_MS = 60_000;

const isOnThisComputersClock = (drop: TimeSpan): boolean => {
  const sinceReconnectMs = Date.now() - drop.to;
  return sinceReconnectMs >= -CLOCK_TOLERANCE_MS && sinceReconnectMs <= LONGEST_SYNC_AFTER_RECONNECT_MS;
};

export const downWhileAwakeMs = (drop: TimeSpan | undefined, sleepRecorder: SleepRecorder): number => {
  if (!drop) return 0;
  const downMs = drop.to - drop.from;
  return isOnThisComputersClock(drop) ? downMs - sleepRecorder.sleptMsDuring(drop) : downMs;
};
