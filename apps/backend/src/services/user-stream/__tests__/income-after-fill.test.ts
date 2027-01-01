import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockSyncWalletIncome = vi.fn();
vi.mock('../../income-events/syncFromBinance', () => ({
  syncWalletIncome: (...args: unknown[]) => mockSyncWalletIncome(...args),
}));

const mockEmitWalletUpdate = vi.fn();
vi.mock('../../websocket', () => ({ getWebSocketService: () => ({ emitWalletUpdate: mockEmitWalletUpdate }) }));

import { cancelIncomeSyncsAfterFill, scheduleIncomeSyncAfterFill } from '../income-after-fill';
import type { UserStreamContext } from '../types';

const LONGER_THAN_EVERY_TRY_MS = 60_000;
const wallet = { id: 'w1' };
const ctx = { getCachedWallet: vi.fn(async () => wallet) } as unknown as UserStreamContext;

describe('scheduleIncomeSyncAfterFill', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockSyncWalletIncome.mockResolvedValue({ inserted: 2, linked: 2 });
  });
  afterEach(() => {
    cancelIncomeSyncsAfterFill();
    vi.useRealTimers();
  });

  it('stores the income of the fill and tells the screen', async () => {
    scheduleIncomeSyncAfterFill(ctx, 'w1');
    await vi.advanceTimersByTimeAsync(LONGER_THAN_EVERY_TRY_MS);

    expect(mockSyncWalletIncome.mock.calls).toEqual([[wallet]]);
    expect(mockEmitWalletUpdate.mock.calls).toEqual([['w1', {}]]);
  });

  it('reads once for the parts of one order', async () => {
    scheduleIncomeSyncAfterFill(ctx, 'w1');
    scheduleIncomeSyncAfterFill(ctx, 'w1');
    scheduleIncomeSyncAfterFill(ctx, 'w1');
    await vi.advanceTimersByTimeAsync(LONGER_THAN_EVERY_TRY_MS);

    expect(mockSyncWalletIncome).toHaveBeenCalledTimes(1);
  });

  it('reads once more when the exchange has not published the income yet', async () => {
    mockSyncWalletIncome.mockResolvedValueOnce({ inserted: 0, linked: 0 });
    scheduleIncomeSyncAfterFill(ctx, 'w1');
    await vi.advanceTimersByTimeAsync(LONGER_THAN_EVERY_TRY_MS);

    expect(mockSyncWalletIncome).toHaveBeenCalledTimes(2);
    expect(mockEmitWalletUpdate).toHaveBeenCalledTimes(1);
  });

  it('gives up after the second read without income', async () => {
    mockSyncWalletIncome.mockResolvedValue({ inserted: 0, linked: 0 });
    scheduleIncomeSyncAfterFill(ctx, 'w1');
    await vi.advanceTimersByTimeAsync(LONGER_THAN_EVERY_TRY_MS);

    expect(mockSyncWalletIncome).toHaveBeenCalledTimes(2);
    expect(mockEmitWalletUpdate).not.toHaveBeenCalled();
  });

  it('reads nothing after the stream is shut down', async () => {
    scheduleIncomeSyncAfterFill(ctx, 'w1');
    cancelIncomeSyncsAfterFill();
    await vi.advanceTimersByTimeAsync(LONGER_THAN_EVERY_TRY_MS);

    expect(mockSyncWalletIncome).not.toHaveBeenCalled();
  });
});
