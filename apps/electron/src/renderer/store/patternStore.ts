import { createPanelSelectionStore } from './panelSelection';

export const PATTERNS_PREFERENCE_KEY = 'patternsByPanel';

export const usePatternStore = createPanelSelectionStore(PATTERNS_PREFERENCE_KEY);
