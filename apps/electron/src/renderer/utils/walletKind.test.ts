import { describe, expect, it } from 'vitest';
import { isBinanceSpotAccount } from './walletKind';

describe('isBinanceSpotAccount', () => {
  it.each([
    ['live', 'SPOT', true],
    ['testnet', 'SPOT', true],
    ['paper', 'SPOT', false],
    ['live', 'FUTURES', false],
  ] as const)('%s %s is %s', (walletType, marketType, expected) => {
    expect(isBinanceSpotAccount({ walletType, marketType })).toBe(expected);
  });

  it('is false without a wallet', () => {
    expect(isBinanceSpotAccount(null)).toBe(false);
  });
});
