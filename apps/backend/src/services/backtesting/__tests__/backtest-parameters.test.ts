import { describe, expect, it } from 'vitest';
import { withParameters } from '../backtest-parameters';
import { createMockBacktestConfig } from './helpers/mockData';

describe('withParameters', () => {
  it('sends each parameter to who reads it: the engine or the strategy', () => {
    const config = withParameters(createMockBacktestConfig({ strategyParams: { kept: 1 } }), { positionSizePercent: 20, maxTotalExposure: 50, commission: 0.1, rsiPeriod: 7 });
    expect(config).toMatchObject({ positionSizePercent: 20, maxTotalExposure: 0.5, commission: 0.001, strategyParams: { kept: 1, rsiPeriod: 7 } });
    expect(config).not.toHaveProperty('rsiPeriod');
  });

  it('keeps the parameters of the strategy when only the engine changes', () => {
    expect(withParameters(createMockBacktestConfig({ strategyParams: { kept: 1 } }), { minConfidence: 60 }).strategyParams).toEqual({ kept: 1 });
  });
});
