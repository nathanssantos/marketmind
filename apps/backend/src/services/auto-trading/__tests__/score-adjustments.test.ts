import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADX_TREND, ROTATION_FILTERS } from '../../../constants';
import type { RotationConfig } from '../dynamic-symbol-rotation';
import type { SymbolScore } from '../opportunity-scoring';

const mocks = vi.hoisted(() => ({
  findKlines: vi.fn(),
  checkAdxCondition: vi.fn(),
  getEma21Direction: vi.fn(),
}));

vi.mock('../../../db', () => ({ db: { query: { klines: { findMany: mocks.findKlines } } } }));
vi.mock('../../filters/adx-filter', () => ({ checkAdxCondition: mocks.checkAdxCondition }));
vi.mock('../../filters/btc-correlation-filter', () => ({ getEma21Direction: mocks.getEma21Direction }));

import { adjustScoresToTheMarket } from '../rotation/score-adjustments';

const HOUR_MS = 60 * 60 * 1000;
const CANDLES = Math.max(ADX_TREND.MIN_KLINES_REQUIRED, ROTATION_FILTERS.MIN_BTC_KLINES);

const storedCandles = Array.from({ length: CANDLES }, (_, index) => ({
  symbol: 'BTCUSDT',
  interval: '1h',
  marketType: 'FUTURES',
  openTime: new Date(index * HOUR_MS),
  closeTime: new Date((index + 1) * HOUR_MS - 1),
  open: '100',
  high: '101',
  low: '99',
  close: '100',
  volume: '1',
}));

const config = (filters: Partial<RotationConfig>): RotationConfig => ({
  enabled: true,
  limit: 10,
  interval: '1h',
  excludedSymbols: [],
  marketType: 'FUTURES',
  ...filters,
});

const scoreOf = (compositeScore: number): SymbolScore => ({ symbol: 'ETHUSDT', compositeScore }) as SymbolScore;

describe('adjustScoresToTheMarket', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findKlines.mockResolvedValue(storedCandles);
    mocks.checkAdxCondition.mockResolvedValue({ adx: ADX_TREND.CHOPPY_MARKET_THRESHOLD - 1 });
    mocks.getEma21Direction.mockResolvedValue({ direction: 'BULLISH', price: 100, ema21: 99 });
  });

  it('lowers the scores of a market without trend when the BTC correlation filter is off', async () => {
    const scores = [scoreOf(100)];

    const market = await adjustScoresToTheMarket(scores, config({ useBtcCorrelationFilter: false, useAdxTrendStrength: true }));

    expect(market.isChoppyMarket).toBe(true);
    expect(market.btcTrend).toBe('NEUTRAL');
    expect(scores[0]?.compositeScore).toBe(100 * ROTATION_FILTERS.CHOPPY_MARKET_PENALTY);
  });

  it('reads the BTC trend and leaves the scores alone when only the correlation filter is on', async () => {
    const scores = [scoreOf(100)];

    const market = await adjustScoresToTheMarket(scores, config({ useBtcCorrelationFilter: true, useAdxTrendStrength: false }));

    expect(market.btcTrend).toBe('BULLISH');
    expect(scores[0]?.compositeScore).toBe(100);
    expect(mocks.checkAdxCondition).not.toHaveBeenCalled();
  });

  it('does not read the BTC candles when no filter needs them', async () => {
    await adjustScoresToTheMarket([scoreOf(100)], config({ useBtcCorrelationFilter: false, useAdxTrendStrength: false }));

    expect(mocks.findKlines).not.toHaveBeenCalled();
  });
});
