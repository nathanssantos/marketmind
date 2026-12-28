import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAt } from '../../utils/run-at';

const DAY_MS = 1000 * 60 * 60 * 24;
const DAYS_BEYOND_ONE_TIMER = 30;

describe('runAt', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs once at a deadline further away than one timer can hold, and never asks for a longer timer', () => {
    const action = vi.fn();
    const timers = vi.spyOn(globalThis, 'setTimeout');

    runAt(new Date(Date.now() + DAYS_BEYOND_ONE_TIMER * DAY_MS), action);
    vi.advanceTimersByTime(DAYS_BEYOND_ONE_TIMER * DAY_MS - 1);
    expect(action).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(action).toHaveBeenCalledOnce();
    expect(Math.max(...timers.mock.calls.map(([, delay]) => delay ?? 0))).toBeLessThan(2 ** 31);
  });

  it('runs at once for a deadline in the past', () => {
    const action = vi.fn();

    runAt(new Date(Date.now() - DAY_MS), action);
    vi.advanceTimersByTime(0);

    expect(action).toHaveBeenCalledOnce();
  });

  it('does not run after it is cancelled, not even on its second timer', () => {
    const action = vi.fn();
    const cancel = runAt(new Date(Date.now() + DAYS_BEYOND_ONE_TIMER * DAY_MS), action);
    vi.advanceTimersByTime((DAYS_BEYOND_ONE_TIMER - 1) * DAY_MS);

    cancel();
    vi.advanceTimersByTime(DAY_MS * 2);

    expect(action).not.toHaveBeenCalled();
  });
});
