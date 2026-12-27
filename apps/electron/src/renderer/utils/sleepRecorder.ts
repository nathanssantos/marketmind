export const SLEEP_CHECK_INTERVAL_MS = 15_000;
export const SLEEP_GAP_MS = 30_000;

export interface TimeSpan {
  from: number;
  to: number;
}

export interface SleepRecorder {
  start: () => () => void;
  sleptMsDuring: (span: TimeSpan) => number;
}

const overlapMs = (a: TimeSpan, b: TimeSpan): number => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));

export const createSleepRecorder = (): SleepRecorder => {
  const sleeps: TimeSpan[] = [];
  let lastAwakeAt = Date.now();

  const checkForSleep = (): void => {
    const now = Date.now();
    if (now - lastAwakeAt > SLEEP_GAP_MS) sleeps.push({ from: lastAwakeAt, to: now });
    lastAwakeAt = now;
  };

  return {
    start: () => {
      lastAwakeAt = Date.now();
      const id = setInterval(checkForSleep, SLEEP_CHECK_INTERVAL_MS);
      return () => clearInterval(id);
    },
    sleptMsDuring: (span) => {
      checkForSleep();
      return sleeps.reduce((total, sleep) => total + overlapMs(sleep, span), 0);
    },
  };
};
