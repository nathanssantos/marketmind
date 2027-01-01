import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../db', () => ({
  db: {
    query: { klines: { findMany: vi.fn() } },
    delete: vi.fn(() => ({ where: vi.fn() })),
  },
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn() },
  serializeError: (e: unknown) => e,
}));

vi.mock('../../services/klines/kline-validator', () => ({
  corruptionOf: vi.fn(() => null),
  staleCorruptionOf: vi.fn(() => null),
  spikeCorruptionOf: vi.fn(() => null),
  mismatchesWithExchange: vi.fn(() => []),
}));

vi.mock('../../services/klines/binance-klines', () => ({
  fetchBinanceKlinesBatch: vi.fn(async () => new Map()),
}));

import { db } from '../../db';
import { detectAndFixMisalignedKlines } from '../../services/kline-maintenance/corruption-detection';
import type { ActivePair } from '../../services/kline-maintenance/types';

const makePair = (interval: string, symbol = 'BTCUSDT', marketType = 'FUTURES'): ActivePair => ({
  symbol,
  interval: interval as ActivePair['interval'],
  marketType: marketType as ActivePair['marketType'],
});

describe('detectAndFixMisalignedKlines', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['1w', '1M', '1y'] as const)('should skip alignment check for %s interval', async (interval) => {
    const pair = makePair(interval);
    const result = await detectAndFixMisalignedKlines(pair);
    expect(result).toBe(0);
    expect(db.query.klines.findMany).not.toHaveBeenCalled();
  });

  it.each(['1h', '4h', '1d'] as const)('should check alignment for %s interval', async (interval) => {
    vi.mocked(db.query.klines.findMany).mockResolvedValue([]);
    const pair = makePair(interval);
    const result = await detectAndFixMisalignedKlines(pair);
    expect(result).toBe(0);
    expect(db.query.klines.findMany).toHaveBeenCalled();
  });

  it('should not delete aligned klines for 1h', async () => {
    const hourMs = 3600000;
    const baseTime = Math.floor(Date.now() / hourMs) * hourMs;
    vi.mocked(db.query.klines.findMany).mockResolvedValue([
      { openTime: new Date(baseTime - hourMs * 2), closeTime: new Date(baseTime - hourMs * 2 + hourMs - 1), symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES', open: '50000', high: '50100', low: '49900', close: '50050', volume: '1000', quoteVolume: '0', trades: 100, takerBuyBaseVolume: '0', takerBuyQuoteVolume: '0' },
      { openTime: new Date(baseTime - hourMs), closeTime: new Date(baseTime - 1), symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES', open: '50050', high: '50200', low: '49950', close: '50100', volume: '1100', quoteVolume: '0', trades: 110, takerBuyBaseVolume: '0', takerBuyQuoteVolume: '0' },
    ] as never);

    const pair = makePair('1h');
    const result = await detectAndFixMisalignedKlines(pair);
    expect(result).toBe(0);
    expect(db.delete).not.toHaveBeenCalled();
  });

  it('should delete misaligned klines for 1h', async () => {
    const hourMs = 3600000;
    const baseTime = Math.floor(Date.now() / hourMs) * hourMs;
    const misalignedTime = baseTime - hourMs + 5000;

    vi.mocked(db.query.klines.findMany).mockResolvedValue([
      { openTime: new Date(misalignedTime), closeTime: new Date(misalignedTime + hourMs - 1), symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES', open: '50000', high: '50100', low: '49900', close: '50050', volume: '1000', quoteVolume: '0', trades: 100, takerBuyBaseVolume: '0', takerBuyQuoteVolume: '0' },
    ] as never);

    const deleteMock = vi.fn(() => ({ where: vi.fn() }));
    vi.mocked(db.delete).mockImplementation(deleteMock as never);

    const pair = makePair('1h');
    const result = await detectAndFixMisalignedKlines(pair);
    expect(result).toBe(1);
    expect(db.delete).toHaveBeenCalledTimes(1);
  });
});
