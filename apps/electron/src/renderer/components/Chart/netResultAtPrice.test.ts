import { describe, expect, it } from 'vitest';
import { mapExecutionToOrder } from './executionToOrder';
import type { BackendExecution } from './orderLineTypes';
import { netPercentAtPrice } from './netResultAtPrice';
import { formatSignedPercent } from './signedPercent';

const ENTRY_PRICE = 49258.45714286;

const heldTrade = (costs: Partial<BackendExecution> = {}) => mapExecutionToOrder({
  id: 'held', symbol: 'BTCUSDT', side: 'LONG', status: 'open', entryPrice: String(ENTRY_PRICE), quantity: '0.035', leverage: 5, marketType: 'FUTURES', ...costs,
} as BackendExecution, 'w1');

describe('netPercentAtPrice', () => {
  it('takes the paid entry fee, the exit fee and the funding off the result of the stop', () => {
    const percent = netPercentAtPrice([heldTrade({ entryFee: '0.389', accumulatedFunding: '-0.86' })], 49_660.4);
    expect(percent).toBeCloseTo(3.47, 1);
  });

  it('estimates the entry fee while it is not known', () => {
    const withEstimate = netPercentAtPrice([heldTrade()], 49_660.4);
    const withPaidFee = netPercentAtPrice([heldTrade({ entryFee: String(ENTRY_PRICE * 0.035 * 0.0005) })], 49_660.4);
    expect(withEstimate).toBeCloseTo(withPaidFee, 6);
  });

  it('shows a stop at the entry price as a loss, because the fees are still paid', () => {
    expect(netPercentAtPrice([heldTrade()], ENTRY_PRICE)).toBeLessThan(0);
  });

  it('puts the sign before the number', () => {
    expect(formatSignedPercent(3.414)).toBe('+3.41%');
    expect(formatSignedPercent(-4.75)).toBe('-4.75%');
  });
});
