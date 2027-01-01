import { assert, describe, it, expect } from 'vitest';
import { checkMarketRegime, getStrategyStrategyType } from '../services/filters';
import type { Kline } from '@marketmind/types';

const createKline = (close: number, high: number, low: number, index: number): Kline => ({
  openTime: Date.now() + index * 60000,
  open: String(close),
  high: String(high),
  low: String(low),
  close: String(close),
  volume: '1000',
  closeTime: Date.now() + (index + 1) * 60000 - 1,
  quoteVolume: '10000',
  trades: 100,
  takerBuyBaseVolume: '500',
  takerBuyQuoteVolume: '5000',
});

const VOLATILITY_WAVE_CANDLES = 12;
const createWavyTrendingKlines = (count: number): Kline[] =>
  Array.from({ length: count }, (_, i) => {
    const base = 100 + i * 0.5;
    return createKline(base, base + 1 + Math.sin(i / VOLATILITY_WAVE_CANDLES) * 0.3, base - 0.5, i);
  });

const createTrendingKlines = (count: number): Kline[] => {
  const klines: Kline[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = 100 + i * 0.5;
    klines.push(createKline(base, base + 1, base - 0.5, i));
  }
  return klines;
};

const createRangingKlines = (count: number): Kline[] => {
  const klines: Kline[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = 100 + Math.sin(i * 0.5) * 2;
    klines.push(createKline(base, base + 0.5, base - 0.5, i));
  }
  return klines;
};

describe('Market Regime Filter', () => {
  describe('getStrategyStrategyType', () => {
    it('should return TREND_FOLLOWING for trend setups', () => {
      expect(getStrategyStrategyType('larry-williams-9-3')).toBe('TREND_FOLLOWING');
      expect(getStrategyStrategyType('hull-ma-trend')).toBe('TREND_FOLLOWING');
    });

    it('should return MEAN_REVERSION for bounce setups', () => {
      expect(getStrategyStrategyType('oversold-bounce')).toBe('MEAN_REVERSION');
      expect(getStrategyStrategyType('support-bounce')).toBe('MEAN_REVERSION');
    });

    it('should return ANY for unknown setups', () => {
      expect(getStrategyStrategyType('unknown-setup')).toBe('ANY');
    });
  });

  describe('checkMarketRegime', () => {
    describe('trending market', () => {
      it('should identify trending market with high ADX', async () => {
        const result = await checkMarketRegime(createWavyTrendingKlines(100), 'larry-williams-9-3');

        expect(result.adx).toBeGreaterThanOrEqual(25);
        expect(result.volatilityLevel).not.toBe('EXTREME');
        expect(result).toMatchObject({ regime: 'TRENDING', recommendedStrategy: 'TREND_FOLLOWING' });
      });

      it('allows a trend setup and blocks a reversal one', async () => {
        const klines = createWavyTrendingKlines(100);

        expect((await checkMarketRegime(klines, 'larry-williams-9-3')).isAllowed).toBe(true);
        expect((await checkMarketRegime(klines, 'oversold-bounce')).isAllowed).toBe(false);
      });
    });

    describe('ranging market', () => {
      it('should identify ranging market with low ADX', async () => {
        const klines = createRangingKlines(50);
        const result = await checkMarketRegime(klines, 'larry-williams-9-3');

        expect(result.adx).not.toBeNull();
        assert(result.adx && result.adx < 20);
        expect(result.regime).toBe('RANGING');
        expect(result.recommendedStrategy).toBe('MEAN_REVERSION');
      });
    });

    describe('edge cases', () => {
      it('should block when insufficient klines', async () => {
        const klines = createTrendingKlines(20);
        const result = await checkMarketRegime(klines, 'larry-williams-9-3');

        expect(result.isAllowed).toBe(false);
        expect(result.reason).toContain('No data');
      });

      it('should return all required fields', async () => {
        const klines = createTrendingKlines(50);
        const result = await checkMarketRegime(klines, 'larry-williams-9-3');

        expect(result).toHaveProperty('isAllowed');
        expect(result).toHaveProperty('regime');
        expect(result).toHaveProperty('adx');
        expect(result).toHaveProperty('plusDI');
        expect(result).toHaveProperty('minusDI');
        expect(result).toHaveProperty('atr');
        expect(result).toHaveProperty('atrPercentile');
        expect(result).toHaveProperty('volatilityLevel');
        expect(result).toHaveProperty('recommendedStrategy');
        expect(result).toHaveProperty('reason');
      });
    });
  });
});
