import { useCallback, useRef } from 'react';
import { create } from 'zustand';
import { trpc } from '../services/trpc';

export type PreferenceCategory = 'chart' | 'ui' | 'trading' | 'layout';

interface PreferencesState {
  isHydrated: boolean;
  chart: Record<string, unknown>;
  ui: Record<string, unknown>;
  trading: Record<string, unknown>;
  layout: Record<string, unknown>;

  hydrate: (allPrefs: Record<string, Record<string, unknown>>) => void;
  set: (category: PreferenceCategory, key: string, value: unknown) => void;
  reset: () => void;
}

const FLUSH_DEBOUNCE_MS = 300;

let pendingWrites: Record<PreferenceCategory, Record<string, unknown>> = {
  chart: {},
  ui: {},
  trading: {},
  layout: {},
};
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const flushToBackend = async () => {
  const writes = pendingWrites;
  pendingWrites = { chart: {}, ui: {}, trading: {}, layout: {} };

  for (const [category, prefs] of Object.entries(writes)) {
    if (Object.keys(prefs).length === 0) continue;
    try {
      await trpc.preferences.bulkSet.mutate({
        category: category as PreferenceCategory,
        preferences: prefs,
      });
    } catch (e) {
      console.error(`[preferences] Failed to sync ${category}:`, e);
    }
  }
};

const queueFlush = () => {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => { void flushToBackend(); }, FLUSH_DEBOUNCE_MS);
};

export const immediateFlushPreferences = async (): Promise<void> => {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flushToBackend();
};

export const usePreferencesStore = create<PreferencesState>()((set) => ({
  isHydrated: false,
  chart: {},
  ui: {},
  trading: {},
  layout: {},

  hydrate: (allPrefs) =>
    set({
      isHydrated: true,
      chart: allPrefs['chart'] ?? {},
      ui: allPrefs['ui'] ?? {},
      trading: allPrefs['trading'] ?? {},
      layout: allPrefs['layout'] ?? {},
    }),

  set: (category, key, value) => {
    set((state) => ({
      [category]: { ...state[category], [key]: value },
    }));
    pendingWrites[category][key] = value;
    queueFlush();
  },

  reset: () => {
    if (flushTimer) clearTimeout(flushTimer);
    pendingWrites = { chart: {}, ui: {}, trading: {}, layout: {} };
    set({ isHydrated: false, chart: {}, ui: {}, trading: {}, layout: {} });
  },
}));

type PreferenceUpdate<T> = T | ((previous: T) => T);

const createPreferenceHook = (category: PreferenceCategory) =>
  <T>(key: string, defaultValue: T): [T, (value: PreferenceUpdate<T>) => void] => {
    const defaultRef = useRef(defaultValue);
    const savedOrDefault = useCallback(
      (state: PreferencesState): T => (state[category][key] === undefined ? defaultRef.current : (state[category][key] as T)),
      [key],
    );
    const value = usePreferencesStore(savedOrDefault);

    const setValue = useCallback(
      (update: PreferenceUpdate<T>): void => {
        const store = usePreferencesStore.getState();
        const next = typeof update === 'function' ? (update as (previous: T) => T)(savedOrDefault(store)) : update;
        store.set(category, key, next);
      },
      [key, savedOrDefault],
    );

    return [value, setValue];
  };

export const useChartPref = createPreferenceHook('chart');
export const useUIPref = createPreferenceHook('ui');
export const useTradingPref = createPreferenceHook('trading');
