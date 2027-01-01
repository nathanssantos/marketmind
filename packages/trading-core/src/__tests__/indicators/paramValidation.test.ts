import { describe, expect, it } from 'vitest';
import { sanitizeIndicatorParams } from '../../indicators/paramValidation';

describe('sanitizeIndicatorParams', () => {
  it('fills missing keys with catalog defaults', () => {
    const { params, errors } = sanitizeIndicatorParams('stoch', {});
    expect(errors).toEqual([]);
    expect(params['period']).toBeDefined();
    expect(params['smoothK']).toBeDefined();
    expect(params['smoothD']).toBeDefined();
  });

  it('coerces numeric strings to numbers', () => {
    const { params, errors } = sanitizeIndicatorParams('rsi', { period: '21' });
    expect(errors).toEqual([]);
    expect(params['period']).toBe(21);
  });

  it('clamps numbers to spec min/max', () => {
    const { params, errors } = sanitizeIndicatorParams('rsi', { period: -5 });
    expect(errors).toEqual([]);
    expect(typeof params['period']).toBe('number');
    expect(params['period'] as number).toBeGreaterThanOrEqual(1);
  });

  it('rounds integer params', () => {
    const { params } = sanitizeIndicatorParams('rsi', { period: 14.7 });
    expect(params['period']).toBe(15);
  });

  it('reports unknown keys as errors but still returns sanitized params', () => {
    const { params, errors } = sanitizeIndicatorParams('rsi', { period: 14, kPeriod: 10 });
    expect(params['period']).toBe(14);
    expect(errors.find((e) => e.field === 'kPeriod')).toBeDefined();
  });

  it('returns error for unknown catalog type', () => {
    const { params, errors } = sanitizeIndicatorParams('does-not-exist', {});
    expect(params).toEqual({});
    expect(errors[0]?.field).toBe('catalogType');
  });

  it('handles null/undefined raw input', () => {
    const a = sanitizeIndicatorParams('rsi', null);
    const b = sanitizeIndicatorParams('rsi', undefined);
    expect(a.params['period']).toBeDefined();
    expect(b.params['period']).toBeDefined();
  });
});
