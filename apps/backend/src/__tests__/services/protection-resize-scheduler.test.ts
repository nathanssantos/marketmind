import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createProtectionResizeScheduler,
  RESIZE_DEBOUNCE_MS,
  SIZE_INCREASE_COALESCE_MS,
  type ProtectionLegPrices,
  type ProtectionResizeOutcome,
} from '../../services/user-stream/debounced-sltp-update';

const EXECUTION_ID = 'execution-1';
const NEXT_EXECUTION_ID = 'execution-2';
const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const OTHER_SYMBOL = 'ETHUSDT';
const TICKET_STOP = '96.5';
const NEWER_TICKET_STOP = '97';
const TICKET_TARGET = '125';
const JUST_UNDER_COALESCE_MS = SIZE_INCREASE_COALESCE_MS - 1;
const JUST_OVER_COALESCE_MS = SIZE_INCREASE_COALESCE_MS + 1;
const RUN_DURATION_MS = 400;

const BOTH_LEGS_PLACED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'PLACED', takeProfit: 'PLACED' };
const STOP_REFUSED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'REFUSED', takeProfit: 'PLACED' };
const EXECUTION_NOT_OPEN: ProtectionResizeOutcome = { executionOpen: false, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED' };

interface RecordedRun {
  atMs: number;
  symbol: string;
  legPrices: ProtectionLegPrices;
}

const createRecordedScheduler = (outcomes: ProtectionResizeOutcome[] = [], runDurationMs = 0) => {
  const startedAt = Date.now();
  const runs: RecordedRun[] = [];
  const scheduler = createProtectionResizeScheduler(async (_executionId, _walletId, symbol, legPrices) => {
    const outcome = outcomes[runs.length] ?? BOTH_LEGS_PLACED;
    runs.push({ atMs: Date.now() - startedAt, symbol, legPrices });
    if (runDurationMs > 0) await new Promise((resolve) => setTimeout(resolve, runDurationMs));
    return outcome;
  });
  const schedule = (options?: Parameters<typeof scheduler.schedule>[3], symbol = SYMBOL) =>
    scheduler.schedule(EXECUTION_ID, WALLET_ID, symbol, options);
  return { scheduler, schedule, runs, runTimes: () => runs.map((run) => run.atMs) };
};

describe('protection resize scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs a size increase after the short wait and not before', async () => {
    const { schedule, runTimes } = createRecordedScheduler();

    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(JUST_UNDER_COALESCE_MS);
    expect(runTimes()).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(runTimes()).toEqual([SIZE_INCREASE_COALESCE_MS]);

    await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);
    expect(runTimes()).toEqual([SIZE_INCREASE_COALESCE_MS]);
  });

  it('debounces any other schedule and restarts the wait on each new one', async () => {
    const { schedule, runTimes } = createRecordedScheduler();

    schedule();
    await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS - 1);
    schedule({ sizeIncreased: false });
    await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS - 1);
    expect(runTimes()).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(runTimes()).toEqual([2 * RESIZE_DEBOUNCE_MS - 1]);
  });

  it('lets a schedule that arrives during the short wait join it without restarting it', async () => {
    const { schedule, runTimes } = createRecordedScheduler();

    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(JUST_UNDER_COALESCE_MS);
    schedule();
    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(2 * RESIZE_DEBOUNCE_MS);

    expect(runTimes()).toEqual([SIZE_INCREASE_COALESCE_MS]);
  });

  it('replaces a pending debounce by the short wait when a size increase arrives', async () => {
    const { schedule, runTimes } = createRecordedScheduler();

    schedule();
    await vi.advanceTimersByTimeAsync(100);
    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(2 * RESIZE_DEBOUNCE_MS);

    expect(runTimes()).toEqual([100 + SIZE_INCREASE_COALESCE_MS]);
  });

  it('debounces a size increase that repeats within the debounce window of a run', async () => {
    const { schedule, runTimes } = createRecordedScheduler();

    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(SIZE_INCREASE_COALESCE_MS);
    await vi.advanceTimersByTimeAsync(1000);
    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(2 * RESIZE_DEBOUNCE_MS);

    expect(runTimes()).toEqual([SIZE_INCREASE_COALESCE_MS, SIZE_INCREASE_COALESCE_MS + 1000 + RESIZE_DEBOUNCE_MS]);
  });

  it('runs a size increase after the short wait again once the debounce window of the last run has passed', async () => {
    const { schedule, runTimes } = createRecordedScheduler();

    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(SIZE_INCREASE_COALESCE_MS + RESIZE_DEBOUNCE_MS);
    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(SIZE_INCREASE_COALESCE_MS);

    expect(runTimes()).toEqual([SIZE_INCREASE_COALESCE_MS, 2 * SIZE_INCREASE_COALESCE_MS + RESIZE_DEBOUNCE_MS]);
  });

  describe('an add that changes the size and the price of the legs', () => {
    it('does one run with the price when the size arrives first and the price just under the short wait later', async () => {
      const { schedule, runs } = createRecordedScheduler();

      schedule({ sizeIncreased: true });
      await vi.advanceTimersByTimeAsync(JUST_UNDER_COALESCE_MS);
      schedule({ legPrices: { stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET } });
      await vi.advanceTimersByTimeAsync(2 * RESIZE_DEBOUNCE_MS);

      expect(runs).toEqual([{ atMs: SIZE_INCREASE_COALESCE_MS, symbol: SYMBOL, legPrices: { stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET } }]);
    });

    it('does one run with the price when the price arrives first and the size later', async () => {
      const { schedule, runs } = createRecordedScheduler();

      schedule({ legPrices: { stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET } });
      await vi.advanceTimersByTimeAsync(JUST_OVER_COALESCE_MS);
      schedule({ sizeIncreased: true });
      await vi.advanceTimersByTimeAsync(2 * RESIZE_DEBOUNCE_MS);

      expect(runs).toEqual([{ atMs: JUST_OVER_COALESCE_MS + SIZE_INCREASE_COALESCE_MS, symbol: SYMBOL, legPrices: { stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET } }]);
    });

    it('does a second run for the price when it arrives just over the short wait after the size', async () => {
      const { schedule, runs } = createRecordedScheduler();

      schedule({ sizeIncreased: true });
      await vi.advanceTimersByTimeAsync(JUST_OVER_COALESCE_MS);
      schedule({ legPrices: { stopLoss: TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(2 * RESIZE_DEBOUNCE_MS);

      expect(runs).toEqual([
        { atMs: SIZE_INCREASE_COALESCE_MS, symbol: SYMBOL, legPrices: {} },
        { atMs: JUST_OVER_COALESCE_MS + RESIZE_DEBOUNCE_MS, symbol: SYMBOL, legPrices: { stopLoss: TICKET_STOP } },
      ]);
    });
  });

  describe('the price each leg must have after the run', () => {
    it('merges per leg, the newest price winning and an absent leg keeping what it had', async () => {
      const { schedule, runs } = createRecordedScheduler();

      schedule({ legPrices: { stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET } });
      schedule({ legPrices: { stopLoss: NEWER_TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{ stopLoss: NEWER_TICKET_STOP, takeProfit: TICKET_TARGET }]);
    });

    it('is dropped once the leg is placed', async () => {
      const { schedule, runs } = createRecordedScheduler([BOTH_LEGS_PLACED]);

      schedule({ legPrices: { stopLoss: TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);
      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{ stopLoss: TICKET_STOP }, {}]);
    });

    it('is kept for the next run when the leg is refused', async () => {
      const { schedule, runs } = createRecordedScheduler([STOP_REFUSED]);

      schedule({ legPrices: { stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET } });
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);
      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{ stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET }, { stopLoss: TICKET_STOP }]);
    });

    it('is dropped when the execution is no longer open', async () => {
      const { schedule, runs } = createRecordedScheduler([EXECUTION_NOT_OPEN]);

      schedule({ legPrices: { stopLoss: TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);
      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{ stopLoss: TICKET_STOP }, {}]);
    });

    it('keeps a newer price that arrived while the run that placed the older one was in flight', async () => {
      const { schedule, runs } = createRecordedScheduler([BOTH_LEGS_PLACED], RUN_DURATION_MS);

      schedule({ legPrices: { stopLoss: TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      schedule({ legPrices: { stopLoss: NEWER_TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(RUN_DURATION_MS + RESIZE_DEBOUNCE_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{ stopLoss: TICKET_STOP }, { stopLoss: NEWER_TICKET_STOP }]);
    });

    it('never reaches another execution of the same wallet and symbol', async () => {
      const { scheduler, schedule, runs } = createRecordedScheduler([STOP_REFUSED]);

      schedule({ legPrices: { stopLoss: TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);
      scheduler.schedule(NEXT_EXECUTION_ID, WALLET_ID, SYMBOL);
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{ stopLoss: TICKET_STOP }, {}]);
    });

    it('survives the late outcome of a run of the execution that came before', async () => {
      const { scheduler, schedule, runs } = createRecordedScheduler([EXECUTION_NOT_OPEN], RUN_DURATION_MS);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      scheduler.schedule(NEXT_EXECUTION_ID, WALLET_ID, SYMBOL, { legPrices: { stopLoss: NEWER_TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(RUN_DURATION_MS + RESIZE_DEBOUNCE_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{}, { stopLoss: NEWER_TICKET_STOP }]);
    });
  });

  it('keeps each wallet and symbol on its own wait', async () => {
    const { schedule, runs } = createRecordedScheduler();

    schedule({ sizeIncreased: true });
    schedule(undefined, OTHER_SYMBOL);
    await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

    expect(runs.map((run) => [run.symbol, run.atMs])).toEqual([[SYMBOL, SIZE_INCREASE_COALESCE_MS], [OTHER_SYMBOL, RESIZE_DEBOUNCE_MS]]);
  });

  it('starts the next run of a wallet and symbol only after the one in flight has finished', async () => {
    const longRunMs = RESIZE_DEBOUNCE_MS + RUN_DURATION_MS;
    const { schedule, runTimes } = createRecordedScheduler([], longRunMs);

    schedule({ sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(SIZE_INCREASE_COALESCE_MS);
    schedule();
    await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);
    expect(runTimes()).toEqual([SIZE_INCREASE_COALESCE_MS]);

    await vi.advanceTimersByTimeAsync(RUN_DURATION_MS);
    expect(runTimes()).toEqual([SIZE_INCREASE_COALESCE_MS, SIZE_INCREASE_COALESCE_MS + longRunMs]);
  });

  it('runs nothing after every pending wait is cancelled', async () => {
    const { scheduler, schedule, runTimes } = createRecordedScheduler();

    schedule({ sizeIncreased: true });
    schedule(undefined, OTHER_SYMBOL);
    scheduler.cancelAll();
    await vi.advanceTimersByTimeAsync(2 * RESIZE_DEBOUNCE_MS);

    expect(runTimes()).toEqual([]);
  });
});
