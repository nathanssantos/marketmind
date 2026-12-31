import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  automaticEntriesInProgress,
  automaticEntryOfOrderStored,
  claimAutomaticEntry,
  closeAfterUnknownSubmit,
  finishSendingAutomaticEntry,
  forgetAutomaticEntries,
  isAutomaticEntryInProgress,
  startSendingAutomaticEntry,
} from '../automatic-entry-claims';

const warn = vi.hoisted(() => vi.fn());

vi.mock('../../../logging/logger', () => ({ logger: { warn } }));

const TARGET = { walletId: 'wallet', symbol: 'BTCUSDT' };
const HALF_A_MINUTE_MS = 30_000;
const A_MINUTE_MS = 60_000;

const watch = (orderId: string, side: 'BUY' | 'SELL' = 'BUY'): { isOver: () => boolean } => {
  let over = false;
  void automaticEntryOfOrderStored({ ...TARGET, orderId, side }).then(() => {
    over = true;
  });
  return { isOver: () => over };
};

const claimAndSend = (): (() => void) | null => {
  const release = claimAutomaticEntry(TARGET);
  startSendingAutomaticEntry(TARGET, 'BUY');
  return release;
};

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

describe('automatic entry claims', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    warn.mockClear();
  });

  afterEach(() => {
    forgetAutomaticEntries();
    vi.useRealTimers();
  });

  it('gives one symbol of a wallet to one entry at a time', () => {
    const release = claimAutomaticEntry(TARGET);

    expect(claimAutomaticEntry(TARGET)).toBeNull();
    expect(claimAutomaticEntry({ ...TARGET, symbol: 'ETHUSDT' })).not.toBeNull();
    expect(claimAutomaticEntry({ ...TARGET, walletId: 'other' })).not.toBeNull();

    release?.();
    expect(isAutomaticEntryInProgress(TARGET)).toBe(false);
    expect(claimAutomaticEntry(TARGET)).not.toBeNull();
  });

  it('lists the entries in progress of one wallet, each with its finished signal', async () => {
    const release = claimAutomaticEntry(TARGET);
    claimAutomaticEntry({ ...TARGET, walletId: 'wallet-2' });
    const entries = automaticEntriesInProgress(TARGET.walletId);
    let finished = false;
    void entries[0]?.finished.then(() => {
      finished = true;
    });
    await settle();

    expect(entries.map(({ symbol }) => symbol)).toEqual([TARGET.symbol]);
    expect(finished).toBe(false);

    release?.();
    await settle();
    expect(finished).toBe(true);
    expect(automaticEntriesInProgress(TARGET.walletId)).toEqual([]);
  });

  it('is not released by an entry that already ended', () => {
    const releaseFirst = claimAutomaticEntry(TARGET);
    releaseFirst?.();
    claimAutomaticEntry(TARGET);

    releaseFirst?.();

    expect(isAutomaticEntryInProgress(TARGET)).toBe(true);
  });

  it('holds the report of its order until the entry ends', async () => {
    const release = claimAndSend();
    const report = watch('1');
    finishSendingAutomaticEntry(TARGET, '1');
    await settle();
    expect(report.isOver()).toBe(false);

    release?.();
    await settle();

    expect(report.isOver()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets the report of another order go on as soon as its own order is known', async () => {
    claimAndSend();
    const report = watch('2');

    finishSendingAutomaticEntry(TARGET, '1');
    await settle();

    expect(report.isOver()).toBe(true);
  });

  it('lets a report go on when the entry ends without an order', async () => {
    const release = claimAndSend();
    const report = watch('1');

    release?.();
    await settle();

    expect(report.isOver()).toBe(true);
  });

  it('lets the report go on with a warning when the entry takes too long', async () => {
    claimAndSend();
    finishSendingAutomaticEntry(TARGET, '1');
    const report = watch('1');

    await vi.advanceTimersByTimeAsync(HALF_A_MINUTE_MS - 1);
    expect(report.isOver()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(report.isOver()).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('lets a report go on as soon as the send fails', async () => {
    claimAndSend();
    const report = watch('2');
    await settle();
    expect(report.isOver()).toBe(false);

    finishSendingAutomaticEntry(TARGET, null);
    await settle();

    expect(report.isOver()).toBe(true);
  });

  it('never holds a report of the other side, nor one that comes before the send', async () => {
    claimAutomaticEntry(TARGET);
    const beforeTheSend = watch('1');
    startSendingAutomaticEntry(TARGET, 'BUY');
    const stopFill = watch('2', 'SELL');
    await settle();

    expect(beforeTheSend.isOver()).toBe(true);
    expect(stopFill.isOver()).toBe(true);
  });

  it('opens a futures symbol again a minute after an unknown outcome, and a spot symbol only after a restart', async () => {
    closeAfterUnknownSubmit(TARGET, 'FUTURES');
    closeAfterUnknownSubmit({ ...TARGET, symbol: 'SPOTUSDT' }, 'SPOT');
    await vi.advanceTimersByTimeAsync(A_MINUTE_MS - 1);
    expect(claimAutomaticEntry(TARGET)).toBeNull();

    await vi.advanceTimersByTimeAsync(1);

    expect(claimAutomaticEntry(TARGET)).not.toBeNull();
    expect(claimAutomaticEntry({ ...TARGET, symbol: 'SPOTUSDT' })).toBeNull();
  });
});
