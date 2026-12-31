import { create } from 'zustand';

interface PanActivityState {
  isPanning: boolean;
  beginPan: (panelId: string) => void;
  endPan: (panelId: string) => void;
}

const panningPanels = new Set<string>();

export const usePanActivityStore = create<PanActivityState>((set) => ({
  isPanning: false,
  beginPan: (panelId) => {
    panningPanels.add(panelId);
    set({ isPanning: true });
  },
  endPan: (panelId) => {
    panningPanels.delete(panelId);
    set({ isPanning: panningPanels.size > 0 });
  },
}));

export const isPanActive = (): boolean => usePanActivityStore.getState().isPanning;
