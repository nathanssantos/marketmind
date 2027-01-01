import { TIME_MS } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const readFuturesWallets = vi.fn(async () => []);
vi.mock('../../../db', () => ({ db: { select: () => ({ from: () => ({ where: readFuturesWallets }) }) } }));

const { startIncomeSync } = await import('../../../services/income-events/syncFromBinance');

describe('startIncomeSync', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('syncs after the delay and then again every hour', async () => {
    startIncomeSync({ delayFirstSync: TIME_MS.MINUTE });
    await vi.advanceTimersByTimeAsync(TIME_MS.MINUTE);
    expect(readFuturesWallets).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3 * TIME_MS.HOUR);
    expect(readFuturesWallets).toHaveBeenCalledTimes(4);
  });
});
