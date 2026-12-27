import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../logger';
import { ENTRY_PLACEMENT_WAIT_MS, runEntryPlacement, waitForEntryPlacement } from '../entry-placement';

const EXECUTION_ID = 'execution-1';

const observe = (wait: Promise<void>): { ended: () => boolean } => {
  let ended = false;
  void wait.then(() => {
    ended = true;
  });
  return { ended: () => ended };
};

describe('waiting for the protection an entry is placing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not wait when nothing is being placed', async () => {
    const wait = observe(waitForEntryPlacement(EXECUTION_ID));
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.ended()).toBe(true);
  });

  it('ends as soon as the placement ends', async () => {
    let finish: () => void = () => undefined;
    const placement = runEntryPlacement(EXECUTION_ID, () => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    const wait = observe(waitForEntryPlacement(EXECUTION_ID));
    await vi.advanceTimersByTimeAsync(ENTRY_PLACEMENT_WAIT_MS - 1);
    expect(wait.ended()).toBe(false);

    finish();
    await placement;
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.ended()).toBe(true);
  });

  it('gives up after the limit, with a warning, when the placement never ends', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    void runEntryPlacement(EXECUTION_ID, () => new Promise<void>(() => undefined));
    const wait = observe(waitForEntryPlacement(EXECUTION_ID));
    await vi.advanceTimersByTimeAsync(ENTRY_PLACEMENT_WAIT_MS);
    expect(wait.ended()).toBe(true);
    expect(warn).toHaveBeenCalledWith({ executionId: EXECUTION_ID, waitedMs: ENTRY_PLACEMENT_WAIT_MS }, expect.any(String));
  });

  it('ends without an error when the placement fails', async () => {
    const placement = runEntryPlacement('execution-2', async () => {
      throw new Error('refused');
    });
    const wait = waitForEntryPlacement('execution-2');
    await expect(placement).rejects.toThrow('refused');
    await expect(wait).resolves.toBeUndefined();
  });
});
