import { createPanelSelectionStore } from './panelSelection';

export const STRATEGIES_PREFERENCE_KEY = 'strategiesByPanel';

export const useStrategyStore = createPanelSelectionStore(STRATEGIES_PREFERENCE_KEY);
