import { describe, expect, it } from 'vitest';
import { STOCHASTIC_HTF_MAPPING, getOneStepAboveTimeframe } from '../services/filters';

describe('STOCHASTIC_HTF_MAPPING', () => {
  it('should map each timeframe to one step above', () => {
    expect(STOCHASTIC_HTF_MAPPING['1m']).toBe('3m');
    expect(STOCHASTIC_HTF_MAPPING['3m']).toBe('5m');
    expect(STOCHASTIC_HTF_MAPPING['5m']).toBe('15m');
    expect(STOCHASTIC_HTF_MAPPING['15m']).toBe('30m');
    expect(STOCHASTIC_HTF_MAPPING['30m']).toBe('1h');
    expect(STOCHASTIC_HTF_MAPPING['1h']).toBe('2h');
    expect(STOCHASTIC_HTF_MAPPING['2h']).toBe('4h');
    expect(STOCHASTIC_HTF_MAPPING['4h']).toBe('6h');
    expect(STOCHASTIC_HTF_MAPPING['6h']).toBe('8h');
    expect(STOCHASTIC_HTF_MAPPING['8h']).toBe('12h');
    expect(STOCHASTIC_HTF_MAPPING['12h']).toBe('1d');
    expect(STOCHASTIC_HTF_MAPPING['1d']).toBe('3d');
    expect(STOCHASTIC_HTF_MAPPING['3d']).toBe('1w');
    expect(STOCHASTIC_HTF_MAPPING['1w']).toBe('1M');
  });
});

describe('getOneStepAboveTimeframe', () => {
  it('should return the HTF for known intervals', () => {
    expect(getOneStepAboveTimeframe('1h')).toBe('2h');
    expect(getOneStepAboveTimeframe('4h')).toBe('6h');
    expect(getOneStepAboveTimeframe('1d')).toBe('3d');
  });

  it('should return null for unknown intervals', () => {
    expect(getOneStepAboveTimeframe('1M')).toBeNull();
    expect(getOneStepAboveTimeframe('2w')).toBeNull();
    expect(getOneStepAboveTimeframe('unknown')).toBeNull();
  });
});
