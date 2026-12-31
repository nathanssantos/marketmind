import type { MarketType } from '@marketmind/types';
import { trpc } from '@renderer/services/trpc';
import { GRID_VERSION, type LayoutPreset, type SymbolTab } from '@shared/types/layout';
import { useChartLayersStore, type ChartLayerFlags } from './chartLayersStore';
import { migrateSavedPresets } from './layoutMigrations';
import { useLayoutStore } from './layoutStore';
import { usePreferencesStore } from './preferencesStore';

const PERSIST_DEBOUNCE_MS = 500;
const FIRST_GRID_VERSION = 1;

interface SavedLayout {
  symbolTabs?: SymbolTab[];
  activeSymbolTabId?: string;
  activeLayoutId?: string;
  layoutPresets?: LayoutPreset[];
  chartLayers?: Record<string, ChartLayerFlags>;
  gridVersion?: unknown;
}

let persistDebounce: ReturnType<typeof setTimeout> | null = null;
let isHydrated = false;

const persistLayout = (): void => {
  if (!isHydrated) return;
  if (persistDebounce) clearTimeout(persistDebounce);
  persistDebounce = setTimeout(() => {
    const { symbolTabs, activeSymbolTabId, activeLayoutId, layoutPresets } = useLayoutStore.getState();
    const chartLayers = useChartLayersStore.getState().flagsByPanelId;
    const data = JSON.stringify({ symbolTabs, activeSymbolTabId, activeLayoutId, layoutPresets, chartLayers, gridVersion: GRID_VERSION });
    trpc.layout.save.mutate({ data }).catch((error: unknown) => {
      console.warn('[layout] the layout was not saved', error);
    });
  }, PERSIST_DEBOUNCE_MS);
};

useLayoutStore.subscribe(persistLayout);
useChartLayersStore.subscribe(persistLayout);

const activeLayoutIdOf = (saved: SavedLayout, presets: LayoutPreset[] | undefined): string | undefined => {
  const savedId = saved.activeLayoutId
    ?? saved.symbolTabs?.find(({ id }) => id === saved.activeSymbolTabId)?.activeLayoutId;
  const isGone = savedId !== undefined && presets !== undefined && !presets.some(({ id }) => id === savedId);
  return isGone ? presets[0]?.id : savedId;
};

const restoreSavedLayout = (saved: SavedLayout): void => {
  const { symbolTabs, activeSymbolTabId, chartLayers } = saved;
  const savedVersion = typeof saved.gridVersion === 'number' ? saved.gridVersion : FIRST_GRID_VERSION;
  const layoutPresets = saved.layoutPresets && migrateSavedPresets(saved.layoutPresets, savedVersion);
  const activeLayoutId = activeLayoutIdOf(saved, layoutPresets);

  useLayoutStore.getState().hydrate({
    ...(symbolTabs && { symbolTabs }),
    ...(activeSymbolTabId && { activeSymbolTabId }),
    ...(activeLayoutId && { activeLayoutId }),
    ...(layoutPresets && { layoutPresets }),
  });

  if (!chartLayers || typeof chartLayers !== 'object') return;
  const isPanelId = (key: string): boolean => !key.includes(':');
  useChartLayersStore.setState({
    flagsByPanelId: Object.fromEntries(Object.entries(chartLayers).filter(([key]) => isPanelId(key))),
  });
};

const openLastSymbol = (): void => {
  const { symbol, marketType } = usePreferencesStore.getState().chart as { symbol?: string; marketType?: MarketType };
  if (symbol) useLayoutStore.getState().updateTabSymbol('default', symbol, marketType ?? 'FUTURES');
};

export const hydrateLayoutStore = async (): Promise<void> => {
  try {
    const saved = await trpc.layout.get.query() as SavedLayout | null | undefined;
    const hasSavedLayout = [saved?.symbolTabs, saved?.activeSymbolTabId, saved?.layoutPresets].some(Boolean);

    if (saved && hasSavedLayout) restoreSavedLayout(saved);
    else openLastSymbol();
    isHydrated = true;
  } catch (e) {
    console.warn('layoutStore hydrate failed; persistence remains locked', e);
  }
};
