import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetServerTime = vi.fn();

vi.mock('binance', () => ({
  USDMClient: class MockUSDMClient {
    getServerTime(...args: unknown[]): unknown {
      return mockGetServerTime(...args);
    }
    setTimeOffset(): void {}
  },
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn() },
  serializeError: (e: unknown) => e,
}));

import {
  applyBinanceTimeOffset,
  getBinanceTimeOffset,
  refreshBinanceTimeOffset,
  startBinanceTimeSync,
  stopBinanceTimeSync,
} from '../../services/binance/binance-time-sync';

describe('binance-time-sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stopBinanceTimeSync();
  });

  afterEach(() => {
    stopBinanceTimeSync();
    vi.useRealTimers();
  });

  it('computes a negative offset when the local clock is AHEAD of Binance', async () => {
    const localNow = 1_780_000_001_000;
    vi.spyOn(Date, 'now').mockReturnValue(localNow);
    mockGetServerTime.mockResolvedValue(localNow - 1000);

    await startBinanceTimeSync();

    expect(getBinanceTimeOffset()).toBe(-1000);
  });

  it('computes a positive offset when the local clock is BEHIND Binance', async () => {
    const localNow = 1_780_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(localNow);
    mockGetServerTime.mockResolvedValue(localNow + 1500);

    await startBinanceTimeSync();

    expect(getBinanceTimeOffset()).toBe(1500);
  });

  it('stamps the current offset onto a client via setTimeOffset', async () => {
    const localNow = 1_780_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(localNow);
    mockGetServerTime.mockResolvedValue(localNow - 800);
    await startBinanceTimeSync();

    const client = { setTimeOffset: vi.fn(), getTimeOffset: () => 0 };
    applyBinanceTimeOffset(client);

    expect(client.setTimeOffset).toHaveBeenCalledWith(-800);
    expect(client.getTimeOffset()).toBe(-800);
  });

  it('keeps the last known offset when a refresh fails (no reset to 0)', async () => {
    const localNow = 1_780_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(localNow);
    mockGetServerTime.mockResolvedValueOnce(localNow - 1200);
    await startBinanceTimeSync();
    expect(getBinanceTimeOffset()).toBe(-1200);

    mockGetServerTime.mockRejectedValueOnce(new Error('network down'));
    stopBinanceTimeSync();
    await startBinanceTimeSync();

    expect(getBinanceTimeOffset()).toBe(-1200);
  });

  it('is idempotent — a second start() does not double-arm', async () => {
    const localNow = 1_780_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(localNow);
    mockGetServerTime.mockResolvedValue(localNow);

    await startBinanceTimeSync();
    await startBinanceTimeSync();

    expect(mockGetServerTime).toHaveBeenCalledTimes(1);
  });

  it('refreshBinanceTimeOffset dedupes concurrent re-syncs into one /time fetch', async () => {
    const localNow = 1_780_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(localNow);
    let resolveFetch: (v: number) => void = () => {};
    mockGetServerTime.mockReturnValue(new Promise<number>((r) => { resolveFetch = r; }));

    const a = refreshBinanceTimeOffset();
    const b = refreshBinanceTimeOffset();
    const c = refreshBinanceTimeOffset();
    resolveFetch(localNow - 700);
    await Promise.all([a, b, c]);

    expect(mockGetServerTime).toHaveBeenCalledTimes(1);
    expect(getBinanceTimeOffset()).toBe(-700);
  });
});
