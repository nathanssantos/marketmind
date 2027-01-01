import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { shallow } from 'zustand/shallow';
import type { MarketType } from '@marketmind/types';
import { DEFAULT_PAN_MULTIPLIER } from '../services/liveStreamPolicies';
import { isPanActive } from './panActivityStore';

interface PriceEntry {
  price: number;
  timestamp: number;
}

interface DailyOpenEntry {
  open: number;
  lastPrice: number;
  openTime: number;
  updatedAt: number;
}

const dailyOpenKey = (symbol: string, marketType: MarketType): string =>
  `${symbol}:${marketType}`;

interface PriceState {
  prices: Record<string, PriceEntry>;
  dailyOpen: Record<string, DailyOpenEntry>;
  updatePrice: (symbol: string, price: number) => void;
  setDailyOpenBatch: (
    marketType: MarketType,
    entries: { symbol: string; open: number; lastPrice: number; openTime: number }[],
  ) => void;
  getPrice: (symbol: string) => number | null;
}

const MAX_PRICE_SYMBOLS = 500;
const STALE_CLEANUP_THRESHOLD_MS = 300_000;

const symbolListeners = new Map<string, Set<(price: number) => void>>();

const fanout = (symbol: string, price: number): void => {
  const listeners = symbolListeners.get(symbol);
  if (!listeners || listeners.size === 0) return;
  for (const cb of listeners) {
    try {
      cb(price);
    } catch (error) {
      console.warn(`[prices] a listener of ${symbol} threw`, error);
    }
  }
};

export const subscribeToPrice = (symbol: string, cb: (price: number) => void): () => void => {
  let set = symbolListeners.get(symbol);
  if (!set) {
    set = new Set();
    symbolListeners.set(symbol, set);
  }
  set.add(cb);
  return () => {
    const s = symbolListeners.get(symbol);
    if (!s) return;
    s.delete(cb);
    if (s.size === 0) symbolListeners.delete(symbol);
  };
};

const pricesWorthKeeping = (prices: Record<string, PriceEntry>): Record<string, PriceEntry> => {
  const now = Date.now();
  const entries = Object.entries(prices);
  const kept = entries.length <= MAX_PRICE_SYMBOLS
    ? entries.filter(([, { timestamp }]) => now - timestamp < STALE_CLEANUP_THRESHOLD_MS)
    : entries.toSorted(([, a], [, b]) => b.timestamp - a.timestamp).slice(0, MAX_PRICE_SYMBOLS);
  return Object.fromEntries(kept);
};

export const usePriceStore = create<PriceState>()(immer((set, get) => ({
  prices: {},
  dailyOpen: {},

  setDailyOpenBatch: (marketType, entries) => {
    const now = Date.now();
    set((state) => {
      for (const { symbol, open, lastPrice, openTime } of entries) {
        state.dailyOpen[dailyOpenKey(symbol, marketType)] = { open, lastPrice, openTime, updatedAt: now };
      }
    });
  },

  updatePrice: (symbol, price) => {
    const now = Date.now();
    const current = get().prices[symbol];
    if (current && current.timestamp >= now && current.price === price) return;
    if (!current && Object.keys(get().prices).length >= MAX_PRICE_SYMBOLS) set({ prices: pricesWorthKeeping(get().prices) });
    set((state) => {
      state.prices[symbol] = { price, timestamp: now };
    });
    fanout(symbol, price);
  },

  getPrice: (symbol) => get().prices[symbol]?.price ?? null,
})));

const PRICE_THROTTLE_MS = 250;

const throttleWhilePanning = (): number => (isPanActive() ? PRICE_THROTTLE_MS * DEFAULT_PAN_MULTIPLIER : PRICE_THROTTLE_MS);

interface ThrottledPriceSubscription {
  symbols: string[];
  onChange: () => void;
  throttleMs: () => number;
}

const subscribeToPricesThrottled = ({ symbols, onChange, throttleMs }: ThrottledPriceSubscription): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = (): void => {
    timer ??= setTimeout(() => {
      timer = null;
      onChange();
    }, throttleMs());
  };

  const unsubscribes = symbols.map((symbol) => subscribeToPrice(symbol, schedule));
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    if (timer !== null) clearTimeout(timer);
  };
};

const currentPriceOf = (symbol: string): number | null => usePriceStore.getState().prices[symbol]?.price ?? null;

export const useFastPriceForSymbol = (symbol: string): number | null => {
  const [price, setPrice] = useState(() => currentPriceOf(symbol));

  useEffect(() => {
    const refresh = (): void => setPrice(currentPriceOf(symbol));
    refresh();
    return subscribeToPricesThrottled({ symbols: [symbol], onChange: refresh, throttleMs: () => PRICE_THROTTLE_MS });
  }, [symbol]);

  return price;
};

const roundToCents = (value: number): number => Math.round(value * 100) / 100;

const dailyChangePctOf = (symbol: string, marketType: MarketType): number | null => {
  const entry = usePriceStore.getState().dailyOpen[dailyOpenKey(symbol, marketType)];
  if (!entry || entry.open <= 0) return null;
  const changePct = (((currentPriceOf(symbol) ?? entry.lastPrice) - entry.open) / entry.open) * 100;
  return Number.isFinite(changePct) ? roundToCents(changePct) : null;
};

export const useDailyChangePct = (symbol: string, marketType: MarketType): number | null => {
  const dailyEntry = usePriceStore((s) => s.dailyOpen[dailyOpenKey(symbol, marketType)]);
  const [changePct, setChangePct] = useState(() => dailyChangePctOf(symbol, marketType));

  useEffect(() => {
    const refresh = (): void => setChangePct(dailyChangePctOf(symbol, marketType));
    refresh();
    return subscribeToPricesThrottled({ symbols: [symbol], onChange: refresh, throttleMs: throttleWhilePanning });
  }, [symbol, marketType, dailyEntry]);

  return changePct;
};

const pricesOf = (symbols: string[]): Record<string, number> =>
  Object.fromEntries(
    symbols.flatMap((symbol) => {
      const price = currentPriceOf(symbol);
      return price === null ? [] : [[symbol, price]];
    }),
  );

const NO_PRICES: Record<string, number> = {};

export const usePricesForSymbols = (symbols: string[]): Record<string, number> => {
  const joinedSymbols = [...symbols].sort((a, b) => a.localeCompare(b)).join(',');
  const [prices, setPrices] = useState(NO_PRICES);

  useEffect(() => {
    const watched = joinedSymbols ? joinedSymbols.split(',') : [];
    const refresh = (): void => setPrices((current) => {
      const latest = pricesOf(watched);
      return shallow(current, latest) ? current : latest;
    });
    refresh();
    return subscribeToPricesThrottled({ symbols: watched, onChange: refresh, throttleMs: throttleWhilePanning });
  }, [joinedSymbols]);

  return prices;
};
