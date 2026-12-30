import { describe, expect, it } from 'vitest';
import { isBinanceSpotAccount } from './walletKind';

describe('isBinanceSpotAccount', () => {
  it.each([
    ['live', 'SPOT', 'BINANCE', true],
    ['testnet', 'SPOT', 'BINANCE', true],
    ['paper', 'SPOT', 'BINANCE', false],
    ['live', 'FUTURES', 'BINANCE', false],
    ['live', 'SPOT', 'INTERACTIVE_BROKERS', false],
  ] as const)('%s %s on %s is %s', (walletType, marketType, exchange, expected) => {
    expect(isBinanceSpotAccount({ walletType, marketType, exchange })).toBe(expected);
  });

  it('is false without a wallet', () => {
    expect(isBinanceSpotAccount(null)).toBe(false);
  });
});
