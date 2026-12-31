import { useEffect } from 'react';
import { create } from 'zustand';
import { fetchUsdtBrlRate } from '../services/exchangeRateService';

const REFRESH_INTERVAL_MS = 60_000;

interface CurrencyState {
  usdtBrlRate: number;
  showBrlValues: boolean;
  hydrate: (data: Record<string, unknown>) => void;
  refreshRate: () => Promise<void>;
}

let isRefreshing = false;

export const useCurrencyStore = create<CurrencyState>()((set) => ({
  usdtBrlRate: 6,
  showBrlValues: true,

  hydrate: ({ showBrlValues }) => {
    if (typeof showBrlValues === 'boolean') set({ showBrlValues });
  },

  refreshRate: async () => {
    if (isRefreshing) return;
    isRefreshing = true;
    try {
      set({ usdtBrlRate: await fetchUsdtBrlRate() });
    } finally {
      isRefreshing = false;
    }
  },
}));

export const useCurrencyAutoRefresh = (): void => {
  const refreshRate = useCurrencyStore((s) => s.refreshRate);

  useEffect(() => {
    void refreshRate();
    const interval = setInterval(() => { void refreshRate(); }, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [refreshRate]);
};

export const convertUsdtToBrl = (usdt: number, rate: number): number => usdt * rate;
