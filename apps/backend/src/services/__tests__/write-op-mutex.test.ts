import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import { closeAfterAShortWait, isPassedByAClose, takeTurn, withWriteLock, __resetWriteOpMutexForTests } from '../executions/write-op-mutex';

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn() },
}));

describe('writeOpMutex', () => {
  beforeEach(() => {
    __resetWriteOpMutexForTests();
  });

  it('runs single op and returns its value', async () => {
    const result = await withWriteLock('w1', 'BTCUSDT', async () => 42);
    expect(result).toBe(42);
  });

  it('serializes back-to-back ops on the same (walletId, symbol)', async () => {
    const order: number[] = [];
    let bStarted = false;
    const a = withWriteLock('w1', 'BTCUSDT', async () => {
      order.push(1);
      await new Promise((r) => setTimeout(r, 20));
      // If b was running in parallel, bStarted would be true here.
      expect(bStarted).toBe(false);
      order.push(2);
      return 'a';
    });
    const b = withWriteLock('w1', 'BTCUSDT', async () => {
      bStarted = true;
      order.push(3);
      await new Promise((r) => setTimeout(r, 5));
      order.push(4);
      return 'b';
    });
    expect(await a).toBe('a');
    expect(await b).toBe('b');
    expect(order).toEqual([1, 2, 3, 4]);
  });

  it('does NOT serialize ops on different keys', async () => {
    const order: number[] = [];
    const a = withWriteLock('w1', 'BTCUSDT', async () => {
      order.push(1);
      await new Promise((r) => setTimeout(r, 30));
      order.push(2);
    });
    const b = withWriteLock('w1', 'ETHUSDT', async () => {
      order.push(3);
      await new Promise((r) => setTimeout(r, 5));
      order.push(4);
    });
    await Promise.all([a, b]);
    // 'b' (ETHUSDT) should run in parallel with 'a' (BTCUSDT) — different
    // mutex slot, no serialization. Expect interleaving.
    expect(order).toContain(1);
    expect(order).toContain(2);
    expect(order).toContain(3);
    expect(order).toContain(4);
    // 'b' finishes before 'a' (b sleeps 5ms vs a 30ms).
    expect(order.indexOf(4)).toBeLessThan(order.indexOf(2));
  });

  it('releases lock on rejection so the queue advances', async () => {
    const a = withWriteLock('w1', 'BTCUSDT', async () => {
      throw new Error('boom');
    });
    await expect(a).rejects.toThrow('boom');

    // Next op must NOT block.
    const b = await withWriteLock('w1', 'BTCUSDT', async () => 'ok');
    expect(b).toBe('ok');
  });

  it('preserves FIFO order across many concurrent enqueues', async () => {
    const order: number[] = [];
    const ops = Array.from({ length: 10 }, (_, i) =>
      withWriteLock('w1', 'BTCUSDT', async () => {
        order.push(i);
        await new Promise((r) => setTimeout(r, 1));
      }),
    );
    await Promise.all(ops);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('closeAfterAShortWait', () => {
  const target = { walletId: 'w1', symbol: 'BTCUSDT' };
  const never = () => new Promise<void>(() => {});

  beforeEach(() => {
    __resetWriteOpMutexForTests();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs at once when nothing holds the symbol', async () => {
    await expect(closeAfterAShortWait({ ...target, turn: takeTurn(), run: async () => 'closed' })).resolves.toBe('closed');
  });

  it('runs after five seconds when the lock is never freed, and not before', async () => {
    void withWriteLock(target.walletId, target.symbol, never);
    const run = vi.fn(async () => undefined);
    void closeAfterAShortWait({ ...target, turn: takeTurn(), run });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never runs three waiting closes together, and gives each one five seconds', async () => {
    void withWriteLock(target.walletId, target.symbol, never);
    const startedAt: number[] = [];
    const pressedAt = Date.now();
    const run = () => {
      startedAt.push(Date.now() - pressedAt);
      return never();
    };
    for (let press = 1; press <= 3; press += 1) void closeAfterAShortWait({ ...target, turn: takeTurn(), run });

    await vi.advanceTimersByTimeAsync(20_000);

    expect(startedAt).toEqual([5_000, 10_000, 15_000]);
  });

  it('keeps later requests out until the close that passed the lock ends', async () => {
    let freeTheLock: () => void = () => undefined;
    let endTheClose: () => void = () => undefined;
    void withWriteLock(target.walletId, target.symbol, () => new Promise<void>((resolve) => { freeTheLock = resolve; }));
    void closeAfterAShortWait({ ...target, turn: takeTurn(), run: () => new Promise<void>((resolve) => { endTheClose = resolve; }) });
    const later = vi.fn(async () => undefined);
    void withWriteLock(target.walletId, target.symbol, later);

    await vi.advanceTimersByTimeAsync(5_000);
    freeTheLock();
    await vi.advanceTimersByTimeAsync(0);
    expect(later).not.toHaveBeenCalled();
    endTheClose();
    await vi.advanceTimersByTimeAsync(0);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('passes only the requests made before it, on its own symbol', async () => {
    const before = takeTurn();
    const turn = takeTurn();
    const after = takeTurn();
    expect(isPassedByAClose({ ...target, turn: before })).toBe(false);

    await closeAfterAShortWait({ ...target, turn, run: async () => undefined });

    expect(isPassedByAClose({ ...target, turn: before })).toBe(true);
    expect(isPassedByAClose({ ...target, turn: after })).toBe(false);
    expect(isPassedByAClose({ ...target, symbol: 'ETHUSDT', turn: before })).toBe(false);
  });
});
