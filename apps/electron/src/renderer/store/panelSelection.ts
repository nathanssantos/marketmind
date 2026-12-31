import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { usePreferencesStore } from './preferencesStore';

export interface PanelSelectionState {
  enabledIdsByPanelId: Record<string, string[]>;
  hydrate: (data: { enabledIdsByPanelId?: unknown }) => void;
  toggleForPanel: (panelId: string, id: string) => void;
}

const sanitize = (raw: unknown): Record<string, string[]> => {
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(
    Object.entries(raw).flatMap(([panelId, ids]) =>
      Array.isArray(ids) ? [[panelId, ids.filter((id): id is string => typeof id === 'string')]] : [],
    ),
  );
};

export const createPanelSelectionStore = (preferenceKey: string): UseBoundStore<StoreApi<PanelSelectionState>> =>
  create<PanelSelectionState>((set, get) => ({
    enabledIdsByPanelId: {},

    hydrate: ({ enabledIdsByPanelId }) => {
      if (enabledIdsByPanelId === undefined) return;
      set({ enabledIdsByPanelId: sanitize(enabledIdsByPanelId) });
    },

    toggleForPanel: (panelId, id) => {
      const { enabledIdsByPanelId } = get();
      const current = enabledIdsByPanelId[panelId] ?? [];
      const ids = current.includes(id) ? current.filter((enabledId) => enabledId !== id) : [...current, id];
      const next = { ...enabledIdsByPanelId, [panelId]: ids };
      set({ enabledIdsByPanelId: next });

      const preferences = usePreferencesStore.getState();
      if (preferences.isHydrated) preferences.set('chart', preferenceKey, next);
    },
  }));
