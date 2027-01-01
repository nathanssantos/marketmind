import { describe, expect, it } from 'vitest';
import { parseParameterRange } from '../utils/parameter-ranges';
import { validateStrategy } from '../utils/strategies';

describe('validateStrategy', () => {
  it('accepts a built-in Pine strategy and the parameters that something reads', async () => {
    await expect(validateStrategy('ema-crossover', ['stopLossPercent', 'positionSizePercent'])).resolves.toBeUndefined();
  });

  it('names the built-in strategies when the id is unknown', async () => {
    await expect(validateStrategy('setup91')).rejects.toThrow(/Invalid strategy "setup91"[\s\S]*- ema-crossover/);
  });

  it('refuses a parameter that neither the engine nor the strategy reads', async () => {
    await expect(validateStrategy('ema-crossover', ['riskPerTrade'])).rejects.toThrow('Unknown parameter "riskPerTrade"');
  });
});

describe('parseParameterRange', () => {
  const rules = { minValues: 3, analysis: 'sensitivity analysis' };

  it('reads the first, the last and the step between the values', () => {
    expect(parseParameterRange('stopLossPercent=3,1,2', rules)).toEqual({ name: 'stopLossPercent', min: 1, max: 3, step: 1 });
  });

  it.each(['stopLossPercent', 'stopLossPercent=1,2', 'stopLossPercent=1,1,1', 'stopLossPercent=1,2,x'])('refuses %s', (text) => {
    expect(() => parseParameterRange(text, rules)).toThrow();
  });
});
