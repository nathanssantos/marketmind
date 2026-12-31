import { describe, expect, it } from 'vitest';
import { readBacktestConfig, type BacktestOptions } from '../utils/backtest-options';

const REQUIRED: BacktestOptions = {
  strategy: 'ema-crossover',
  symbol: 'BTCUSDT',
  interval: '4h',
  start: '2023-01-01',
  end: '2023-12-31',
  capital: '1000',
  commission: '0.1',
  withTrend: false,
  verbose: false,
};

describe('readBacktestConfig', () => {
  it('leaves the sizing and the limits to the engine when they are not given', () => {
    const config = readBacktestConfig(REQUIRED);
    expect(config).toMatchObject({ symbol: 'BTCUSDT', setupTypes: ['ema-crossover'], initialCapital: 1000, commission: 0.001 });
    const { positionSizePercent, maxConcurrentPositions, maxTotalExposure, dailyLossLimit } = config;
    expect([positionSizePercent, maxConcurrentPositions, maxTotalExposure, dailyLossLimit]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('hands every given option to the engine in the unit it reads', () => {
    const given = { stopLoss: '2', takeProfit: '4', minConfidence: '60', positionSize: '25', maxConcurrent: '3', maxExposure: '50', dailyLossLimit: '5', withTrend: true };
    expect(readBacktestConfig({ ...REQUIRED, ...given })).toMatchObject({
      stopLossPercent: 2,
      takeProfitPercent: 4,
      minConfidence: 60,
      positionSizePercent: 25,
      maxConcurrentPositions: 3,
      maxTotalExposure: 0.5,
      dailyLossLimit: 5,
      useTrendFilter: true,
    });
  });

  it.each([
    [{ positionSize: '0' }, 'Position size must be at least 0.1'],
    [{ positionSize: 'big' }, 'Position size must be a valid number'],
    [{ maxExposure: '150' }, 'Max exposure must be'],
    [{ stopLoss: '4', takeProfit: '2' }, 'Risk/Reward ratio'],
  ])('refuses %o', (given, message) => {
    expect(() => readBacktestConfig({ ...REQUIRED, ...given })).toThrow(message);
  });
});
