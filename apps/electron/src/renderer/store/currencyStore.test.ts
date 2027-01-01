import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchUsdtBrlRate } = vi.hoisted(() => ({ fetchUsdtBrlRate: vi.fn() }));
vi.mock('../services/exchangeRateService', () => ({ fetchUsdtBrlRate }));

import { convertUsdtToBrl, useCurrencyStore } from './currencyStore';

describe('currencyStore', () => {
  describe('convertUsdtToBrl', () => {
    it('should convert USDT to BRL correctly', () => {
      expect(convertUsdtToBrl(100, 5.5)).toBe(550);
    });

    it('should handle zero values', () => {
      expect(convertUsdtToBrl(0, 5.5)).toBe(0);
    });

    it('should handle negative values', () => {
      expect(convertUsdtToBrl(-100, 5.5)).toBe(-550);
    });
  });

  describe('useCurrencyStore', () => {
    beforeEach(() => useCurrencyStore.setState({ usdtBrlRate: 6, showBrlValues: true }));

    it('reads the saved choice of showing values in reais', () => {
      useCurrencyStore.getState().hydrate({ showBrlValues: false });
      expect(useCurrencyStore.getState().showBrlValues).toBe(false);
    });

    it('asks for the rate once while a request is on its way', async () => {
      fetchUsdtBrlRate.mockResolvedValue(5.75);
      const { refreshRate } = useCurrencyStore.getState();

      await Promise.all([refreshRate(), refreshRate()]);

      expect(fetchUsdtBrlRate).toHaveBeenCalledOnce();
      expect(useCurrencyStore.getState().usdtBrlRate).toBe(5.75);
    });
  });
});
