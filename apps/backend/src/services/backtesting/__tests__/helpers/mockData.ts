import type { Kline } from '@marketmind/types';

export const FLAT_PRICE = 100;

const FLAT_RANGE = 0.5;

export const flatKlines = (count: number, movedAt: Record<number, Partial<Pick<Kline, 'high' | 'low'>>> = {}): Kline[] =>
  Array.from({ length: count }, (_, index) => ({
    openTime: Date.UTC(2024, 0, 1, index),
    closeTime: Date.UTC(2024, 0, 1, index + 1) - 1,
    open: String(FLAT_PRICE),
    high: String(FLAT_PRICE + FLAT_RANGE),
    low: String(FLAT_PRICE - FLAT_RANGE),
    close: String(FLAT_PRICE),
    volume: '1000',
    quoteVolume: '100000',
    trades: 10,
    takerBuyBaseVolume: '500',
    takerBuyQuoteVolume: '50000',
    ...movedAt[index],
  }));

export function createMockBacktestConfig(overrides?: Record<string, unknown>) {
  return {
    symbol: 'BTCUSDT',
    interval: '1h',
    startDate: '2024-01-01',
    endDate: '2024-01-31',
    initialCapital: 1000,
    setupTypes: ['setup91'],
    maxPositionSize: 10,
    commission: 0.001,
    useAlgorithmicLevels: false,
    useTrendFilter: false,
    stopLossPercent: 2,
    takeProfitPercent: 6,
    minConfidence: 50,
    ...overrides,
  };
}
