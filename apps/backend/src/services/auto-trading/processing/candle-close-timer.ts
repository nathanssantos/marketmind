import { alignToIntervalStart, getNextOpenTime, TIME_MS, type TimeInterval } from '@marketmind/types';
import { AUTO_TRADING_TIMING } from '../../../constants';

const LONGEST_WAIT_MS = TIME_MS.DAY;

export const msUntilCheckAfterClose = (interval: TimeInterval, now: number): number => {
  const settled = now - AUTO_TRADING_TIMING.FALLBACK_AFTER_CLOSE_MS;
  const nextClose = getNextOpenTime(alignToIntervalStart(settled, interval), interval);
  return nextClose - settled;
};

export const runAfterEachClose = (interval: TimeInterval, run: () => void): (() => void) => {
  let timer: ReturnType<typeof setTimeout>;

  const wait = (): void => {
    const remaining = msUntilCheckAfterClose(interval, Date.now());
    const isLastLeg = remaining <= LONGEST_WAIT_MS;
    timer = setTimeout(() => {
      wait();
      if (isLastLeg) run();
    }, Math.min(remaining, LONGEST_WAIT_MS));
  };

  wait();
  return () => clearTimeout(timer);
};
