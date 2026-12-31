import { describe, expect, it } from 'vitest';
import { storedTrailingValue, symbolTrailingSettings, walletTrailingSettings } from './trailingStopSettings';

type SymbolConfig = Parameters<typeof symbolTrailingSettings>[0];
type WalletConfig = Parameters<typeof symbolTrailingSettings>[1];

const WALLET = {
  trailingActivationPercentLong: '0.8',
  trailingDistanceMode: 'auto',
  trailingStopIndicatorInterval: '1h',
} as WalletConfig;

describe('trailing stop settings', () => {
  it('uses the own values of the symbol first and fills the gaps with the ones of the wallet', () => {
    const own = { useIndividualConfig: true, trailingActivationPercentLong: '0.7', trailingDistanceMode: null } as SymbolConfig;
    expect(symbolTrailingSettings(own, WALLET)).toMatchObject({
      trailingActivationPercentLong: 0.7,
      trailingDistanceMode: 'auto',
      indicatorInterval: '1h',
    });
  });

  it('ignores the values of a symbol that does not use its own config', () => {
    const unused = { useIndividualConfig: false, trailingActivationPercentLong: '0.7' } as SymbolConfig;
    expect(symbolTrailingSettings(unused, WALLET).trailingActivationPercentLong).toBe(0.8);
  });

  it('leaves the interval of a wallet unset while it follows the trade', () => {
    expect(walletTrailingSettings(undefined)).toMatchObject({ trailingStopEnabled: true, indicatorInterval: null });
    expect(symbolTrailingSettings(undefined, undefined).indicatorInterval).toBe('30m');
  });

  it.each([[0.003, '0.003'], [true, true], ['manual', 'manual'], [null, null]] as const)('stores %s as %s', (value, stored) => {
    expect(storedTrailingValue(value)).toBe(stored);
  });
});
