import { beforeEach, describe, expect, it, vi } from 'vitest';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop';
import { trailingStopKlineHolds } from '../../services/trailing-stop/trailing-stop-kline-holds';
import type { TrailingKlineStream } from '../../services/trailing-stop/trailing-stop-klines';
import { runTrailingStopPass } from '../../services/trailing-stop/trailing-stop-pass';

vi.mock('../../services/trailing-stop/trailing-stop', () => ({
  trailingStopService: { klineStreamsRead: vi.fn(), updateTrailingStops: vi.fn() },
}));

vi.mock('../../services/trailing-stop/trailing-stop-kline-holds', () => ({
  trailingStopKlineHolds: { reconcile: vi.fn() },
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
}));

const BTC_30M: TrailingKlineStream = { exchange: 'BINANCE', marketType: 'FUTURES', symbol: 'BTCUSDT', interval: '30m' };
const MOVED_STOP = { executionId: 'execution-1' };

describe('one trailing stop pass', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(trailingStopService.klineStreamsRead).mockResolvedValue([BTC_30M]);
    vi.mocked(trailingStopService.updateTrailingStops).mockResolvedValue([MOVED_STOP] as never);
    vi.mocked(trailingStopKlineHolds.reconcile).mockResolvedValue(undefined);
  });

  it('holds the streams the trailing stops read before it computes them', async () => {
    const updates = await runTrailingStopPass();

    expect(trailingStopKlineHolds.reconcile).toHaveBeenCalledWith([BTC_30M]);
    expect(vi.mocked(trailingStopKlineHolds.reconcile).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(trailingStopService.updateTrailingStops).mock.invocationCallOrder[0]!,
    );
    expect(updates).toEqual([MOVED_STOP]);
  });

  it('still computes the trailing stops when the streams cannot be held', async () => {
    vi.mocked(trailingStopKlineHolds.reconcile).mockRejectedValue(new Error('stream unavailable'));

    const updates = await runTrailingStopPass();

    expect(updates).toEqual([MOVED_STOP]);
  });

  it('still computes the trailing stops when the streams they read cannot be listed', async () => {
    vi.mocked(trailingStopService.klineStreamsRead).mockRejectedValue(new Error('database unreachable'));

    const updates = await runTrailingStopPass();

    expect(trailingStopKlineHolds.reconcile).not.toHaveBeenCalled();
    expect(updates).toEqual([MOVED_STOP]);
  });
});
