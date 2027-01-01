import { describe, expect, it } from 'vitest';
import { calculateKellyPercentage } from '../kelly';

describe('calculateKellyPercentage', () => {
  it('is the edge divided by the reward to risk, in percent', () => {
    expect(calculateKellyPercentage(0.6, 2)).toBeCloseTo(40);
  });

  it('is negative for a losing strategy', () => {
    expect(calculateKellyPercentage(0.3, 1)).toBeCloseTo(-40);
  });
});
