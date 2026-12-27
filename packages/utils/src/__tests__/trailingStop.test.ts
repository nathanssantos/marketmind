import { describe, expect, it } from 'vitest';
import { executionTrails } from '../trailingStop';

const OPENED_BY_HAND = { setupType: null };
const OPENED_BY_AUTO_TRADING = { setupType: 'larry-williams-9-1' };
const OPENED_BY_SCALPING = { setupType: 'scalping-imbalance' };

const WALLET_TRAILING_ON = { trailingStopEnabled: true };
const WALLET_TRAILING_OFF = { trailingStopEnabled: false };

const SYMBOL_OWN_CONFIG_ON = { useIndividualConfig: true, trailingStopEnabled: true };
const SYMBOL_OWN_CONFIG_OFF = { useIndividualConfig: true, trailingStopEnabled: false };
const SYMBOL_OWN_CONFIG_UNTOUCHED = { useIndividualConfig: true, trailingStopEnabled: null };
const SYMBOL_STORED_ON_WITHOUT_OWN_CONFIG = { useIndividualConfig: false, trailingStopEnabled: true };

describe('executionTrails', () => {
  describe('for a position opened by hand', () => {
    it('does not trail on the wallet default alone', () => {
      expect(executionTrails({ execution: OPENED_BY_HAND, symbolConfig: null, walletConfig: WALLET_TRAILING_ON })).toBe(false);
    });

    it('does not trail when the wallet has no config', () => {
      expect(executionTrails({ execution: OPENED_BY_HAND, symbolConfig: null, walletConfig: null })).toBe(false);
    });

    it('trails when the symbol turned its own trailing on', () => {
      expect(executionTrails({ execution: OPENED_BY_HAND, symbolConfig: SYMBOL_OWN_CONFIG_ON, walletConfig: WALLET_TRAILING_ON })).toBe(true);
    });

    it('trails on the symbol own config even when the wallet has trailing off', () => {
      expect(executionTrails({ execution: OPENED_BY_HAND, symbolConfig: SYMBOL_OWN_CONFIG_ON, walletConfig: WALLET_TRAILING_OFF })).toBe(true);
    });

    it('does not trail when the symbol own config never turned trailing on', () => {
      expect(executionTrails({ execution: OPENED_BY_HAND, symbolConfig: SYMBOL_OWN_CONFIG_UNTOUCHED, walletConfig: WALLET_TRAILING_ON })).toBe(false);
    });

    it('does not trail when the symbol turned its own trailing off', () => {
      expect(executionTrails({ execution: OPENED_BY_HAND, symbolConfig: SYMBOL_OWN_CONFIG_OFF, walletConfig: WALLET_TRAILING_ON })).toBe(false);
    });

    it('does not trail when the symbol stored trailing on but does not use its own config', () => {
      expect(executionTrails({ execution: OPENED_BY_HAND, symbolConfig: SYMBOL_STORED_ON_WITHOUT_OWN_CONFIG, walletConfig: WALLET_TRAILING_ON })).toBe(false);
    });

    it('treats an empty setup type as opened by hand', () => {
      expect(executionTrails({ execution: { setupType: '' }, symbolConfig: null, walletConfig: WALLET_TRAILING_ON })).toBe(false);
    });
  });

  describe('for a position opened by auto-trading', () => {
    it('trails on the wallet config', () => {
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: null, walletConfig: WALLET_TRAILING_ON })).toBe(true);
    });

    it('trails when the wallet has no config', () => {
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: null, walletConfig: null })).toBe(true);
    });

    it('does not trail when the wallet config has trailing off', () => {
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: null, walletConfig: WALLET_TRAILING_OFF })).toBe(false);
    });

    it('trails on the symbol own config even when the wallet has trailing off', () => {
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: SYMBOL_OWN_CONFIG_ON, walletConfig: WALLET_TRAILING_OFF })).toBe(true);
    });

    it('does not trail when the symbol turned its own trailing off', () => {
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: SYMBOL_OWN_CONFIG_OFF, walletConfig: WALLET_TRAILING_ON })).toBe(false);
    });

    it('follows the wallet config when the symbol own config never touched the switch', () => {
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: SYMBOL_OWN_CONFIG_UNTOUCHED, walletConfig: WALLET_TRAILING_ON })).toBe(true);
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: SYMBOL_OWN_CONFIG_UNTOUCHED, walletConfig: WALLET_TRAILING_OFF })).toBe(false);
    });

    it('follows the wallet config when the symbol stored a switch but does not use its own config', () => {
      expect(executionTrails({ execution: OPENED_BY_AUTO_TRADING, symbolConfig: { useIndividualConfig: false, trailingStopEnabled: false }, walletConfig: WALLET_TRAILING_ON })).toBe(true);
    });

    it('counts a scalping position as opened by auto-trading', () => {
      expect(executionTrails({ execution: OPENED_BY_SCALPING, symbolConfig: null, walletConfig: WALLET_TRAILING_ON })).toBe(true);
    });
  });
});
