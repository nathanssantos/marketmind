import { create } from 'zustand';

interface PanActivityState {
  activePanels: Set<string>;
  isPanning: boolean;
  beginPan: (panelId: string) => void;
  endPan: (panelId: string) => void;
}

export const usePanActivityStore = create<PanActivityState>((set) => ({
  activePanels: new Set(),
  isPanning: false,
  beginPan: (panelId) =>
    set((state) => {
      if (state.activePanels.has(panelId)) return state;
      const next = new Set(state.activePanels);
      next.add(panelId);
      return { activePanels: next, isPanning: true };
    }),
  endPan: (panelId) =>
    set((state) => {
      if (!state.activePanels.has(panelId)) return state;
      const next = new Set(state.activePanels);
      next.delete(panelId);
      return { activePanels: next, isPanning: next.size > 0 };
    }),
}));

export const isPanActive = (): boolean => usePanActivityStore.getState().isPanning;
