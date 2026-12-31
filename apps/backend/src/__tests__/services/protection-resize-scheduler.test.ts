import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { binanceApiCache } from '../../services/binance/binance-api-cache';
import { PROTECTION_RETRY_DELAYS_MS } from '../../services/protection/protection-retry';
import type { LegNotResized } from '../../services/user-stream/emit-position-toast';
import { createProtectionResizeScheduler, RESIZE_DEBOUNCE_MS, SIZE_INCREASE_COALESCE_MS } from '../../services/user-stream/protection-resize-scheduler';
import type { ProtectionLegPrices, ProtectionResizeOutcome } from '../../services/user-stream/resize-protection';

const { mockEmitNotification } = vi.hoisted(() => ({ mockEmitNotification: vi.fn() }));

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({ emitNotification: mockEmitNotification }),
}));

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
const WELL_AFTER_THE_LAST_RETRY_MS = 600_000;
const BAN_MS = 60_000;
const REJECTION = 'Order would immediately trigger.';
const STOP_REFUSAL: LegNotResized = { symbol: SYMBOL, leg: 'STOP_LOSS', covered: '0.018', quantity: '0.02100000', reason: REJECTION };
const TARGET_REFUSAL: LegNotResized = { symbol: SYMBOL, leg: 'TAKE_PROFIT', covered: null, quantity: '0.02100000', reason: REJECTION };
const STOP_TOAST = {
  type: 'error',
  title: 'Stop loss not resized',
  message: `BTCUSDT: the stop loss still covers 0.018 of the 0.021 position. The app will try again. Reason: ${REJECTION}`,
  translation: { key: 'stopNotResized', params: { symbol: SYMBOL, covered: '0.018', quantity: '0.021', reason: REJECTION } },
};
const TARGET_TOAST = {
  type: 'error',
  title: 'Take profit not resized',
  message: `BTCUSDT: the take profit could not be resized to the 0.021 position. The app will try again. Reason: ${REJECTION}`,
  translation: { key: 'targetResizeFailed', params: { symbol: SYMBOL, quantity: '0.021', reason: REJECTION } },
};
const PRICE_ONLY_REFUSAL: LegNotResized = { ...STOP_REFUSAL, covered: '0.021' };
const STOP_PRICE_ONLY_TOAST = {
  ...STOP_TOAST,
  message: `BTCUSDT: the stop loss could not be resized to the 0.021 position. The app will try again. Reason: ${REJECTION}`,
  translation: { key: 'stopResizeFailed', params: { symbol: SYMBOL, quantity: '0.021', reason: REJECTION } },
};
const STOP_GIVEN_UP_TOAST = {
  type: 'error',
  title: 'Stop loss still not resized',
  message: `BTCUSDT: the stop loss could not be adjusted to the 0.021 position, and the app stopped trying. Set it again. Reason: ${REJECTION}`,
  translation: { key: 'stopResizeGivenUp', params: { symbol: SYMBOL, quantity: '0.021', reason: REJECTION } },
};
const TARGET_GIVEN_UP_TOAST = {
  type: 'error',
  title: 'Take profit still not resized',
  message: `BTCUSDT: the take profit could not be adjusted to the 0.021 position, and the app stopped trying. Set it again. Reason: ${REJECTION}`,
  translation: { key: 'targetResizeGivenUp', params: { symbol: SYMBOL, quantity: '0.021', reason: REJECTION } },
};
const RESIZE_NOT_RUN_TOAST = {
  type: 'error',
  title: 'Protection not adjusted',
  message: 'BTCUSDT: the position changed size, but the app could not adjust its protection orders and stopped trying. Check them on Binance.',
  translation: { key: 'resizeNotRun', params: { symbol: SYMBOL } },
};
const [FIRST_RETRY_MS, SECOND_RETRY_MS, THIRD_RETRY_MS] = PROTECTION_RETRY_DELAYS_MS;

const BOTH_LEGS_PLACED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'PLACED', takeProfit: 'PLACED', refusals: [] };
const STOP_REFUSED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'REFUSED', takeProfit: 'PLACED', refusals: [STOP_REFUSAL] };
const TARGET_REFUSED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'PLACED', takeProfit: 'REFUSED', refusals: [TARGET_REFUSAL] };
const STOP_PRICE_REFUSED: ProtectionResizeOutcome = { ...STOP_REFUSED, refusals: [PRICE_ONLY_REFUSAL] };
const BOTH_LEGS_REFUSED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'REFUSED', takeProfit: 'REFUSED', refusals: [STOP_REFUSAL, TARGET_REFUSAL] };
const NOT_RUN: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED', refusals: [], reasonNotRun: 'Connection terminated' };
const EXECUTION_NOT_OPEN: ProtectionResizeOutcome = { executionOpen: false, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED', refusals: [] };

interface RecordedRun {
  atMs: number;
  symbol: string;
  legPrices: ProtectionLegPrices;
}

const createRecordedScheduler = (outcomes: ProtectionResizeOutcome[] = [], runDurationMs = 0) => {
  const startedAt = Date.now();
  const runs: RecordedRun[] = [];
  const legsOfEachRun: Array<readonly string[]> = [];
  const scheduler = createProtectionResizeScheduler(async ({ symbol, legPrices, legs }) => {
    const outcome = outcomes[runs.length] ?? BOTH_LEGS_PLACED;
    runs.push({ atMs: Date.now() - startedAt, symbol, legPrices });
    legsOfEachRun.push(legs);
    if (runDurationMs > 0) await new Promise((resolve) => setTimeout(resolve, runDurationMs));
    return outcome;
  });
  const schedule = (options?: Parameters<typeof scheduler.schedule>[3], symbol = SYMBOL) =>
    scheduler.schedule(EXECUTION_ID, WALLET_ID, symbol, options);
  return { scheduler, schedule, runs, legsOfEachRun, runTimes: () => runs.map((run) => run.atMs) };
};

describe('protection resize scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockEmitNotification.mockReset();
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

  describe('a refused leg', () => {
    it('is announced, retried after 5 s, 30 s and 120 s, then announced as given up', async () => {
      const { schedule, runTimes } = createRecordedScheduler([STOP_REFUSED, STOP_REFUSED, STOP_REFUSED, STOP_REFUSED]);
      expect(PROTECTION_RETRY_DELAYS_MS).toEqual([5_000, 30_000, 120_000]);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);
      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, STOP_TOAST]]);

      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);
      const firstRetryAt = RESIZE_DEBOUNCE_MS + FIRST_RETRY_MS;
      const secondRetryAt = firstRetryAt + SECOND_RETRY_MS;
      expect(runTimes()).toEqual([RESIZE_DEBOUNCE_MS, firstRetryAt, secondRetryAt, secondRetryAt + THIRD_RETRY_MS]);
      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, STOP_TOAST], [WALLET_ID, STOP_GIVEN_UP_TOAST]]);
    });

    it('is the only leg sent again, and each leg still refused gets its own last notice', async () => {
      const { schedule, legsOfEachRun } = createRecordedScheduler([BOTH_LEGS_REFUSED, BOTH_LEGS_REFUSED, TARGET_REFUSED, TARGET_REFUSED]);

      schedule();
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(legsOfEachRun).toEqual([['STOP_LOSS', 'TAKE_PROFIT'], ['STOP_LOSS', 'TAKE_PROFIT'], ['STOP_LOSS', 'TAKE_PROFIT'], ['TAKE_PROFIT']]);
      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, STOP_TOAST], [WALLET_ID, TARGET_TOAST], [WALLET_ID, TARGET_GIVEN_UP_TOAST]]);
    });

    it('does not narrow the legs of a newer schedule', async () => {
      const { schedule, legsOfEachRun } = createRecordedScheduler([STOP_REFUSED]);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(legsOfEachRun).toEqual([['STOP_LOSS', 'TAKE_PROFIT'], ['STOP_LOSS', 'TAKE_PROFIT']]);
    });

    it('does not narrow the legs of a schedule that came in during its run', async () => {
      const { schedule, legsOfEachRun } = createRecordedScheduler([STOP_REFUSED], RUN_DURATION_MS);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + RUN_DURATION_MS);

      expect(legsOfEachRun).toEqual([['STOP_LOSS', 'TAKE_PROFIT'], ['STOP_LOSS', 'TAKE_PROFIT']]);
    });

    it('is announced after the other leg was, when a newer schedule came in during the run that refused the other', async () => {
      const { schedule } = createRecordedScheduler([TARGET_REFUSED, STOP_REFUSED], RUN_DURATION_MS);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + RUN_DURATION_MS);

      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, TARGET_TOAST], [WALLET_ID, STOP_TOAST]]);
    });

    it('is not said to cover the old size when only its price was refused', async () => {
      const { schedule } = createRecordedScheduler([STOP_PRICE_REFUSED]);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, STOP_PRICE_ONLY_TOAST]]);
    });

    it('sends one notice for each leg refused', async () => {
      const { schedule } = createRecordedScheduler([BOTH_LEGS_REFUSED]);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS);

      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, STOP_TOAST], [WALLET_ID, TARGET_TOAST]]);
    });

    it.each([
      ['both legs are placed', BOTH_LEGS_PLACED],
      ['the execution is no longer open', EXECUTION_NOT_OPEN],
    ])('is not retried again once %s', async (_reason, outcomeOfFirstRetry) => {
      const { schedule, runTimes } = createRecordedScheduler([STOP_REFUSED, outcomeOfFirstRetry]);

      schedule();
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(runTimes()).toEqual([RESIZE_DEBOUNCE_MS, RESIZE_DEBOUNCE_MS + FIRST_RETRY_MS]);
    });

    it('gives its retry up to a newer schedule, which starts the count and the notice over', async () => {
      const { schedule, runTimes } = createRecordedScheduler([STOP_REFUSED, STOP_REFUSED, STOP_REFUSED]);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + FIRST_RETRY_MS);
      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + FIRST_RETRY_MS);

      const newerRunAt = RESIZE_DEBOUNCE_MS + FIRST_RETRY_MS + RESIZE_DEBOUNCE_MS;
      expect(runTimes()).toEqual([RESIZE_DEBOUNCE_MS, RESIZE_DEBOUNCE_MS + FIRST_RETRY_MS, newerRunAt, newerRunAt + FIRST_RETRY_MS]);
      expect(mockEmitNotification).toHaveBeenCalledTimes(2);
    });

    it('is not retried before a ban recorded during the wait has ended', async () => {
      const { schedule, runTimes } = createRecordedScheduler([STOP_REFUSED]);
      const banEndsAt = Date.now() + BAN_MS;
      const banLeft = vi.spyOn(binanceApiCache, 'getBanExpiresIn').mockReturnValue(0);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      banLeft.mockImplementation(() => Math.max(0, banEndsAt - Date.now()));
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(runTimes()).toEqual([RESIZE_DEBOUNCE_MS, BAN_MS]);
      banLeft.mockRestore();
    });

    it('is retried at the price it was refused at', async () => {
      const { schedule, runs } = createRecordedScheduler([STOP_REFUSED, STOP_REFUSED]);

      schedule({ legPrices: { stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET } });
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(runs.map((run) => run.legPrices)).toEqual([{ stopLoss: TICKET_STOP, takeProfit: TICKET_TARGET }, { stopLoss: TICKET_STOP }, { stopLoss: TICKET_STOP }]);
    });

    it('is neither announced nor retried when everything was cancelled while its run was in flight', async () => {
      const { scheduler, schedule, runTimes } = createRecordedScheduler([STOP_REFUSED], RUN_DURATION_MS);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      scheduler.cancelAll();
      await vi.advanceTimersByTimeAsync(RUN_DURATION_MS);

      expect(vi.getTimerCount()).toBe(0);
      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(runTimes()).toEqual([RESIZE_DEBOUNCE_MS]);
    });
  });

  describe('a run that cannot execute', () => {
    const firstRetryAt = RESIZE_DEBOUNCE_MS + FIRST_RETRY_MS;
    const secondRetryAt = firstRetryAt + SECOND_RETRY_MS;
    const everyRunTime = [RESIZE_DEBOUNCE_MS, firstRetryAt, secondRetryAt, secondRetryAt + THIRD_RETRY_MS];

    it('counts as a failed try, keeps the refused legs and ends with the last known refusal', async () => {
      const { schedule, runTimes, legsOfEachRun } = createRecordedScheduler([STOP_REFUSED, NOT_RUN, NOT_RUN, NOT_RUN]);

      schedule();
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(runTimes()).toEqual(everyRunTime);
      expect(legsOfEachRun).toEqual([['STOP_LOSS', 'TAKE_PROFIT'], ['STOP_LOSS'], ['STOP_LOSS'], ['STOP_LOSS']]);
      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, STOP_TOAST], [WALLET_ID, STOP_GIVEN_UP_TOAST]]);
    });

    it('gets every retry when it is the first one, then says that nothing was adjusted', async () => {
      const { schedule, runTimes } = createRecordedScheduler([NOT_RUN, NOT_RUN, NOT_RUN, NOT_RUN]);

      schedule();
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(runTimes()).toEqual(everyRunTime);
      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, RESIZE_NOT_RUN_TOAST]]);
    });

    it('is retried with both legs and their prices, and says nothing when the retry works', async () => {
      const { schedule, runs, legsOfEachRun } = createRecordedScheduler([NOT_RUN]);

      schedule({ legPrices: { stopLoss: TICKET_STOP } });
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(runs.map(({ legPrices }) => legPrices)).toEqual([{ stopLoss: TICKET_STOP }, { stopLoss: TICKET_STOP }]);
      expect(legsOfEachRun).toEqual([['STOP_LOSS', 'TAKE_PROFIT'], ['STOP_LOSS', 'TAKE_PROFIT']]);
      expect(mockEmitNotification).not.toHaveBeenCalled();
    });

    it('does not bring back a refusal from before a newer schedule', async () => {
      const { schedule } = createRecordedScheduler([STOP_REFUSED, NOT_RUN, NOT_RUN, NOT_RUN, NOT_RUN]);

      schedule();
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 1);
      schedule();
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, STOP_TOAST], [WALLET_ID, RESIZE_NOT_RUN_TOAST]]);
    });

    it('is the same when the run throws', async () => {
      const run = vi.fn().mockRejectedValue(new Error('Connection terminated'));
      const scheduler = createProtectionResizeScheduler(run);

      scheduler.schedule(EXECUTION_ID, WALLET_ID, SYMBOL);
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(run).toHaveBeenCalledTimes(everyRunTime.length);
      expect(mockEmitNotification.mock.calls).toEqual([[WALLET_ID, RESIZE_NOT_RUN_TOAST]]);
    });
  });

  describe('two entries of one symbol', () => {
    interface RunOfEntry {
      executionId: string;
      startedAtMs: number;
      endedAtMs: number;
    }

    const createSchedulerOfTwoEntries = (firstOutcomeOf: Record<string, ProtectionResizeOutcome> = {}) => {
      const startedAt = Date.now();
      const runs: RunOfEntry[] = [];
      const scheduler = createProtectionResizeScheduler(async ({ executionId }) => {
        const isFirstRun = !runs.some((run) => run.executionId === executionId);
        const run = { executionId, startedAtMs: Date.now() - startedAt, endedAtMs: Infinity };
        runs.push(run);
        await new Promise((resolve) => setTimeout(resolve, RUN_DURATION_MS));
        run.endedAtMs = Date.now() - startedAt;
        return (isFirstRun ? firstOutcomeOf[executionId] : undefined) ?? BOTH_LEGS_PLACED;
      });
      const schedule = (executionId: string) => scheduler.schedule(executionId, WALLET_ID, SYMBOL);
      return { schedule, runs };
    };

    it('are both resized, one after the other, when the second is asked for during the wait of the first', async () => {
      const { schedule, runs } = createSchedulerOfTwoEntries();

      schedule(EXECUTION_ID);
      schedule(NEXT_EXECUTION_ID);
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + 2 * RUN_DURATION_MS);

      const firstRunEndsAt = RESIZE_DEBOUNCE_MS + RUN_DURATION_MS;
      expect(runs).toEqual([
        { executionId: EXECUTION_ID, startedAtMs: RESIZE_DEBOUNCE_MS, endedAtMs: firstRunEndsAt },
        { executionId: NEXT_EXECUTION_ID, startedAtMs: firstRunEndsAt, endedAtMs: firstRunEndsAt + RUN_DURATION_MS },
      ]);
    });

    it('keep the retry of a refused leg of the first when the second is resized', async () => {
      const { schedule, runs } = createSchedulerOfTwoEntries({ [EXECUTION_ID]: STOP_REFUSED });

      schedule(EXECUTION_ID);
      await vi.advanceTimersByTimeAsync(RESIZE_DEBOUNCE_MS + RUN_DURATION_MS);
      schedule(NEXT_EXECUTION_ID);
      await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

      expect(runs.map(({ executionId }) => executionId)).toEqual([EXECUTION_ID, NEXT_EXECUTION_ID, EXECUTION_ID]);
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
