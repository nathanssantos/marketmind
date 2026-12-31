import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SHORT_WAIT_MS = 250;
const DEBOUNCE_MS = 3000;
const EXECUTION_ID = 'execution-1';
const STUCK_EXECUTION_ID = 'execution-stuck';
const HELD_EXECUTION_ID = 'execution-held';
const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const TICKET_STOP = '96.5';

const { mockExecuteResize } = vi.hoisted(() => ({
  mockExecuteResize: vi.fn(),
}));

vi.mock('../../services/user-stream/debounced-sltp-update', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/user-stream/debounced-sltp-update')>()),
  executeDebouncedSlTpUpdate: (...args: unknown[]) => mockExecuteResize(...args),
}));

vi.mock('../../services/user-stream/unlinked-protection', () => ({ linkProtectionLeftUnlinked: async () => [] }));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { ENTRY_PLACEMENT_WAIT_MS, runEntryPlacement } from '../../services/user-stream/entry-placement';

describe('futures user stream protection resize wait', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockExecuteResize.mockReset();
    mockExecuteResize.mockResolvedValue({ executionOpen: true, stopLoss: 'PLACED', takeProfit: 'PLACED', refusals: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs the resize of a size increase after 250 ms', async () => {
    const service = new BinanceFuturesUserStreamService();

    service.scheduleDebouncedSlTpUpdate(EXECUTION_ID, WALLET_ID, SYMBOL, { sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(SHORT_WAIT_MS - 1);
    expect(mockExecuteResize).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(mockExecuteResize).toHaveBeenCalledTimes(1);
    expect(mockExecuteResize).toHaveBeenCalledWith({
      ctx: service,
      executionId: EXECUTION_ID,
      walletId: WALLET_ID,
      symbol: SYMBOL,
      legPrices: {},
      legs: ['STOP_LOSS', 'TAKE_PROFIT'],
    });
  });

  it('runs any other resize after 3 s', async () => {
    const service = new BinanceFuturesUserStreamService();

    service.scheduleDebouncedSlTpUpdate(EXECUTION_ID, WALLET_ID, SYMBOL);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
    expect(mockExecuteResize).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(mockExecuteResize).toHaveBeenCalledTimes(1);
  });

  it('runs the resize once the wait limit is over when the entry never finishes placing its orders', async () => {
    const service = new BinanceFuturesUserStreamService();
    void runEntryPlacement(STUCK_EXECUTION_ID, () => new Promise<void>(() => undefined));

    service.scheduleDebouncedSlTpUpdate(STUCK_EXECUTION_ID, WALLET_ID, SYMBOL, { sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(SHORT_WAIT_MS + ENTRY_PLACEMENT_WAIT_MS - 1);
    expect(mockExecuteResize).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(mockExecuteResize).toHaveBeenCalledTimes(1);
  });

  it('does not hold the resize of another entry of the symbol while an entry places its orders', async () => {
    const service = new BinanceFuturesUserStreamService();
    void runEntryPlacement(HELD_EXECUTION_ID, () => new Promise<void>(() => undefined));

    service.scheduleDebouncedSlTpUpdate(HELD_EXECUTION_ID, WALLET_ID, SYMBOL, { sizeIncreased: true });
    service.scheduleDebouncedSlTpUpdate(EXECUTION_ID, WALLET_ID, SYMBOL, { sizeIncreased: true });
    await vi.advanceTimersByTimeAsync(SHORT_WAIT_MS);

    expect(mockExecuteResize.mock.calls.map(([{ executionId }]) => executionId)).toEqual([EXECUTION_ID]);
  });

  it('hands the prices the add carries for the legs to the run', async () => {
    const service = new BinanceFuturesUserStreamService();

    service.scheduleDebouncedSlTpUpdate(EXECUTION_ID, WALLET_ID, SYMBOL, { sizeIncreased: true, legPrices: { stopLoss: TICKET_STOP } });
    await vi.advanceTimersByTimeAsync(SHORT_WAIT_MS);

    expect(mockExecuteResize).toHaveBeenCalledWith({
      ctx: service,
      executionId: EXECUTION_ID,
      walletId: WALLET_ID,
      symbol: SYMBOL,
      legPrices: { stopLoss: TICKET_STOP },
      legs: ['STOP_LOSS', 'TAKE_PROFIT'],
    });
  });

  it('runs no pending resize after shutdown', async () => {
    const service = new BinanceFuturesUserStreamService();

    service.scheduleDebouncedSlTpUpdate(EXECUTION_ID, WALLET_ID, SYMBOL, { sizeIncreased: true });
    service.shutdown();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    expect(mockExecuteResize).not.toHaveBeenCalled();
  });
});
