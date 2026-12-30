import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingEntryRechecks, type PendingEntryRecheck } from '../pending-entry-rechecks';

const LONGER_THAN_EVERY_CHECK_MS = 10 * 60_000;
const target = { walletId: 'w1', symbol: 'BTCUSDT', entryIds: new Set(['e1']) };

describe('PendingEntryRechecks', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('checks three times and then gives up while the position is still there', async () => {
    const rechecks = new PendingEntryRechecks();
    const attempts: number[] = [];
    const checkAgain = async (previous?: PendingEntryRecheck): Promise<void> => {
      if (previous) attempts.push(previous.attempt);
      rechecks.schedule({ ...target, previous, run: checkAgain });
    };

    await checkAgain();
    await vi.advanceTimersByTimeAsync(LONGER_THAN_EVERY_CHECK_MS);

    expect(attempts).toEqual([1, 2, 3]);
  });

  it('keeps one check waiting for each symbol of a wallet', async () => {
    const rechecks = new PendingEntryRechecks();
    const run = vi.fn(async () => undefined);

    rechecks.schedule({ ...target, previous: undefined, run });
    rechecks.schedule({ ...target, previous: undefined, run });
    rechecks.schedule({ ...target, symbol: 'ETHUSDT', previous: undefined, run });
    await vi.advanceTimersByTimeAsync(LONGER_THAN_EVERY_CHECK_MS);

    expect(run).toHaveBeenCalledTimes(2);
  });
});
