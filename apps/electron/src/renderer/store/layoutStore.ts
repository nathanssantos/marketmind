import { create } from 'zustand';
import type {
  SymbolTab,
  LayoutPreset,
  GridPanelConfig,
  ChartPanelConfig,
  NamedPanelConfig,
  LayoutState,
  GridPosition,
  PanelWindowState,
  ChartType,
  PanelKind,
} from '@shared/types/layout';
import { GRID_VERSION, TRADING_RAIL_ROWS } from '@shared/types/layout';
import type { MarketType } from '@marketmind/types';
import { getPanelDef } from '@renderer/grid/panel-registry';
import { usePreferencesStore } from './preferencesStore';
import { trpc } from '@renderer/services/trpc';
import { useChartLayersStore } from './chartLayersStore';
import { DEFAULT_LAYOUT_SEED } from './seed/defaultLayoutSeed';

const generateId = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const createDefaultPanel = (
  timeframe: string,
  gridPosition: GridPosition,
): ChartPanelConfig => ({
  id: generateId(),
  kind: 'chart',
  timeframe,
  chartType: 'kline',
  gridPosition,
  windowState: 'normal',
});

/**
 * v1.10 Track 1 — find a free vertical slot for a new panel (default-layout
 * dropped via the `+ Add panel` menu). Stacks below the lowest existing
 * panel by default; consumers can drag elsewhere afterwards.
 */
const findEmptySlot = (
  grid: GridPanelConfig[],
  size: { w: number; h: number },
  cols = 192,
): GridPosition => {
  const lowestY = grid.reduce(
    (max, p) => Math.max(max, p.gridPosition.y + p.gridPosition.h),
    0,
  );
  const x = Math.max(0, Math.min(cols - size.w, 0));
  return { x, y: lowestY, w: size.w, h: size.h };
};

const createNamedPanel = (
  kind: Exclude<PanelKind, 'chart'>,
  gridPosition: GridPosition,
): NamedPanelConfig => ({
  id: generateId(),
  kind,
  gridPosition,
  windowState: 'normal',
});

/**
 * Starter layout templates surfaced both as the seed layouts for new users
 * and as choices in the "New layout" dialog (LayoutTabBar). Each template
 * builds its grid lazily so each call generates fresh panel ids — needed
 * when the same template is instantiated more than once (e.g. user creates
 * "Trading 2" from the Trading template).
 *
 * The trading variants share an identical panel anatomy (1 primary chart,
 * 2 secondary timeframe charts on the right, ticket / confluence / positions
 * / orders / portfolio rail) — only the chart timeframes differ. The user
 * built and validated this set hand-tuned to the 192-col / 8-row grid.
 */
export type LayoutTemplateKey =
  | 'empty'
  | 'tradingScalp'
  | 'tradingDay'
  | 'tradingSwing'
  | 'tradingMidterm'
  | 'tradingPosition'
  | 'tradingLong'
  | 'autoTrading'
  | 'marketIndicators';

interface LayoutTemplate {
  key: LayoutTemplateKey;
  /** Default name when seeding the user's library (and prefill in the dialog). */
  defaultName: string;
  buildGrid: () => GridPanelConfig[];
}

/** Standard trading layout — 3 chart timeframes + ticket / positions / orders / portfolio rail. */
const buildTradingGrid = (
  primary: string,
  secondary: string,
  tertiary: string,
): GridPanelConfig[] => [
  createDefaultPanel(primary, { x: 0, y: 0, w: 122, h: 82 }),
  createDefaultPanel(secondary, { x: 122, y: 0, w: 37, h: 44 }),
  createDefaultPanel(tertiary, { x: 122, y: 44, w: 37, h: 38 }),
  createNamedPanel('portfolio', { x: 159, y: 0, w: 33, h: TRADING_RAIL_ROWS.portfolio }),
  createNamedPanel('ticket', { x: 159, y: TRADING_RAIL_ROWS.portfolio, w: 33, h: TRADING_RAIL_ROWS.ticket }),
  createNamedPanel('positions', { x: 0, y: 82, w: 96, h: 32 }),
  createNamedPanel('orders', { x: 96, y: 82, w: 96, h: 32 }),
];

export const LAYOUT_TEMPLATES: LayoutTemplate[] = [
  {
    key: 'empty',
    defaultName: 'Empty',
    buildGrid: () => [createDefaultPanel('1h', { x: 0, y: 0, w: 192, h: 80 })],
  },
  {
    key: 'tradingScalp',
    defaultName: '1m / 5m / 15m',
    buildGrid: () => buildTradingGrid('1m', '5m', '15m'),
  },
  {
    key: 'tradingDay',
    defaultName: '5m / 15m / 1h',
    buildGrid: () => buildTradingGrid('5m', '15m', '1h'),
  },
  {
    key: 'tradingSwing',
    defaultName: '15m / 1h / 4h',
    buildGrid: () => buildTradingGrid('15m', '1h', '4h'),
  },
  {
    key: 'tradingMidterm',
    defaultName: '1h / 4h / 1d',
    buildGrid: () => buildTradingGrid('1h', '4h', '1d'),
  },
  {
    key: 'tradingPosition',
    defaultName: '4h / 1d / 1w',
    buildGrid: () => buildTradingGrid('4h', '1d', '1w'),
  },
  {
    key: 'tradingLong',
    defaultName: '1d / 1w / 1M',
    buildGrid: () => buildTradingGrid('1d', '1w', '1M'),
  },
  {
    key: 'autoTrading',
    defaultName: 'Auto-Trading',
    buildGrid: () => [
      createDefaultPanel('15m', { x: 0, y: 0, w: 122, h: 82 }),
      createDefaultPanel('1h', { x: 122, y: 0, w: 37, h: 44 }),
      createDefaultPanel('4h', { x: 122, y: 44, w: 37, h: 38 }),
      createNamedPanel('portfolio', { x: 159, y: 0, w: 33, h: 35 }),
      createNamedPanel('watchers', { x: 159, y: 35, w: 33, h: 47 }),
      createNamedPanel('positions', { x: 0, y: 82, w: 96, h: 32 }),
      createNamedPanel('orders', { x: 96, y: 82, w: 96, h: 32 }),
    ],
  },
  {
    key: 'marketIndicators',
    defaultName: 'Market Indicators',
    buildGrid: () => [
      // 3 rows × h:38 = 114 units, fits the visible grid height.
      // Row 1 — sentiment / valuation (4 × 48)
      createNamedPanel('marketFearGreed', { x: 0, y: 0, w: 48, h: 38 }),
      createNamedPanel('marketBtcDominance', { x: 48, y: 0, w: 48, h: 38 }),
      createNamedPanel('marketMvrv', { x: 96, y: 0, w: 48, h: 38 }),
      createNamedPanel('marketProductionCost', { x: 144, y: 0, w: 48, h: 38 }),
      // Row 2 — positioning / trend (4 × 48)
      createNamedPanel('marketOpenInterest', { x: 0, y: 38, w: 48, h: 38 }),
      createNamedPanel('marketLongShort', { x: 48, y: 38, w: 48, h: 38 }),
      createNamedPanel('marketAltcoinSeason', { x: 96, y: 38, w: 48, h: 38 }),
      createNamedPanel('marketAdx', { x: 144, y: 38, w: 48, h: 38 }),
      // Row 3 — microstructure (2 × 96)
      createNamedPanel('marketOrderBook', { x: 0, y: 76, w: 96, h: 38 }),
      createNamedPanel('marketFundingRates', { x: 96, y: 76, w: 96, h: 38 }),
    ],
  },
];

const getTemplate = (key: LayoutTemplateKey): LayoutTemplate => {
  const t = LAYOUT_TEMPLATES.find((x) => x.key === key);
  if (!t) throw new Error(`Unknown layout template: ${key}`);
  return t;
};

// V3 seed (8 layouts / 6 symbol tabs) sourced from
// `seed/defaultLayoutSeed.ts`. New users start with this snapshot
// pre-bound — meaningful symbol coverage, multi-timeframe layouts,
// and per-panel indicator instances (resolved at activation time
// in `useAutoActivateDefaultIndicators`). The backend's
// `isDefaultLayoutData` guard recognizes this V3 set in addition to
// V1 and V2.
const DEFAULT_LAYOUTS: LayoutPreset[] = DEFAULT_LAYOUT_SEED.layoutPresets;

interface LayoutActions {
  addSymbolTab: (symbol: string, marketType: MarketType) => void;
  removeSymbolTab: (tabId: string) => void;
  setActiveSymbolTab: (tabId: string) => void;
  updateTabSymbol: (tabId: string, symbol: string, marketType: MarketType) => void;
  reorderSymbolTabs: (tabIds: string[]) => void;

  addLayout: (name: string, templateKey?: LayoutTemplateKey) => void;
  duplicateLayout: (layoutId: string, newName?: string) => void;
  removeLayout: (layoutId: string) => void;
  /**
   * v1.5 — global layout state. Switching a layout applies to every
   * symbol tab (decoupled from `SymbolTab.activeLayoutId`). Old
   * `(tabId, layoutId)` callsites updated.
   */
  setActiveLayout: (layoutId: string) => void;
  renameLayout: (layoutId: string, name: string) => void;
  updateGridLayout: (layoutId: string, panels: GridPanelConfig[]) => void;

  updatePanelGridPosition: (layoutId: string, panelId: string, position: GridPosition) => void;
  setPanelWindowState: (layoutId: string, panelId: string, state: PanelWindowState) => void;
  updatePanelConfig: (layoutId: string, panelId: string, updates: Partial<GridPanelConfig>) => void;
  addPanel: (layoutId: string, timeframe: string) => void;
  /** v1.10 — add a single-instance named panel (Ticket, Confluence, etc.) by kind. No-ops if the kind is already on this layout (cardinality enforcement). */
  addNamedPanel: (layoutId: string, kind: Exclude<PanelKind, 'chart'>) => void;
  removePanel: (layoutId: string, panelId: string) => void;
  /** v1.10 — does this layout already contain a panel of this kind? Used by `+ Add panel` menu to grey-out single-instance entries. */
  hasPanelKind: (layoutId: string, kind: PanelKind) => boolean;

  setFocusedPanel: (panelId: string | null) => void;

  setGridEditMode: (enabled: boolean) => void;
  toggleGridEditMode: () => void;

  setPanelTimeframe: (layoutId: string, panelId: string, timeframe: string) => void;
  setPanelChartType: (layoutId: string, panelId: string, chartType: ChartType) => void;

  hydrate: (state: Partial<LayoutState>) => void;
  getActiveTab: () => SymbolTab | undefined;
  getActiveLayout: () => LayoutPreset | undefined;
  getFocusedPanel: () => GridPanelConfig | undefined;
}

export const useLayoutStore = create<LayoutState & LayoutActions>((set, get) => ({
  symbolTabs: DEFAULT_LAYOUT_SEED.symbolTabs,
  activeSymbolTabId: DEFAULT_LAYOUT_SEED.activeSymbolTabId,
  activeLayoutId: DEFAULT_LAYOUT_SEED.activeLayoutId,
  layoutPresets: DEFAULT_LAYOUTS,
  focusedPanelId: null,
  gridEditMode: false,

  setGridEditMode: (enabled) => set({ gridEditMode: enabled }),
  toggleGridEditMode: () => set(state => ({ gridEditMode: !state.gridEditMode })),

  addSymbolTab: (symbol, marketType) => set(state => {
    const id = generateId();
    const newTab: SymbolTab = {
      id,
      symbol,
      marketType,
      order: state.symbolTabs.length,
    };
    return { symbolTabs: [...state.symbolTabs, newTab], activeSymbolTabId: id };
  }),

  removeSymbolTab: (tabId) => set(state => {
    if (state.symbolTabs.length <= 1) return state;
    const filtered = state.symbolTabs.filter(t => t.id !== tabId);
    const activeId = state.activeSymbolTabId === tabId
      ? (filtered[0]?.id ?? '')
      : state.activeSymbolTabId;
    return { symbolTabs: filtered, activeSymbolTabId: activeId };
  }),

  setActiveSymbolTab: (tabId) => set({ activeSymbolTabId: tabId }),

  updateTabSymbol: (tabId, symbol, marketType) => set(state => ({
    symbolTabs: state.symbolTabs.map(t =>
      t.id === tabId ? { ...t, symbol, marketType } : t
    ),
  })),

  reorderSymbolTabs: (tabIds) => set(state => ({
    symbolTabs: tabIds
      .map((id, i) => {
        const tab = state.symbolTabs.find(t => t.id === id);
        return tab ? { ...tab, order: i } : null;
      })
      .filter((t): t is SymbolTab => t !== null),
  })),

  addLayout: (name, templateKey = 'empty') => set(state => {
    const template = getTemplate(templateKey);
    const layout: LayoutPreset = {
      id: generateId(),
      name,
      grid: template.buildGrid(),
      order: state.layoutPresets.length,
    };
    return { layoutPresets: [...state.layoutPresets, layout] };
  }),

  duplicateLayout: (layoutId, newName) => set(state => {
    const source = state.layoutPresets.find(l => l.id === layoutId);
    if (!source) return state;
    const layout: LayoutPreset = {
      id: generateId(),
      name: newName ?? `${source.name} (copy)`,
      // Re-mint each panel id so the duplicate is independent of the source.
      grid: source.grid.map(p => ({ ...p, id: generateId() })),
      order: state.layoutPresets.length,
    };
    return { layoutPresets: [...state.layoutPresets, layout] };
  }),

  removeLayout: (layoutId) => set(state => {
    if (state.layoutPresets.length <= 1) return state;
    const remainingPresets = state.layoutPresets.filter(l => l.id !== layoutId);
    return {
      layoutPresets: remainingPresets,
      activeLayoutId: state.activeLayoutId === layoutId
        ? remainingPresets[0]?.id ?? ''
        : state.activeLayoutId,
    };
  }),

  setActiveLayout: (layoutId) => set({ activeLayoutId: layoutId }),

  renameLayout: (layoutId, name) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId ? { ...l, name } : l
    ),
  })),

  updateGridLayout: (layoutId, panels) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId ? { ...l, grid: panels } : l
    ),
  })),

  updatePanelGridPosition: (layoutId, panelId, position) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId
        ? { ...l, grid: l.grid.map(p => p.id === panelId ? { ...p, gridPosition: position } : p) }
        : l
    ),
  })),

  setPanelWindowState: (layoutId, panelId, windowState) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId
        ? {
            ...l,
            grid: l.grid.map(p => {
              if (p.id !== panelId) return windowState === 'maximized' ? { ...p, windowState: 'normal' as const } : p;
              const savedGridPosition = windowState !== 'normal' && p.windowState === 'normal' ? p.gridPosition : p.savedGridPosition;
              return { ...p, windowState, savedGridPosition };
            }),
          }
        : l
    ),
  })),

  updatePanelConfig: (layoutId, panelId, updates) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId
        ? {
            ...l,
            grid: l.grid.map((p): GridPanelConfig =>
              p.id === panelId ? ({ ...p, ...updates } as GridPanelConfig) : p,
            ),
          }
        : l,
    ),
  })),

  addPanel: (layoutId, timeframe) => set(state => {
    const layout = state.layoutPresets.find(l => l.id === layoutId);
    if (!layout) return state;
    const def = getPanelDef('chart');
    const slot = findEmptySlot(layout.grid, def.defaultLayout);
    return {
      layoutPresets: state.layoutPresets.map(l =>
        l.id === layoutId ? { ...l, grid: [...l.grid, createDefaultPanel(timeframe, slot)] } : l,
      ),
    };
  }),

  addNamedPanel: (layoutId, kind) => set(state => {
    const layout = state.layoutPresets.find(l => l.id === layoutId);
    if (!layout) return state;
    if (layout.grid.some(p => p.kind === kind)) return state;
    const def = getPanelDef(kind);
    const slot = findEmptySlot(layout.grid, def.defaultLayout);
    return {
      layoutPresets: state.layoutPresets.map(l =>
        l.id === layoutId ? { ...l, grid: [...l.grid, createNamedPanel(kind, slot)] } : l,
      ),
    };
  }),

  removePanel: (layoutId, panelId) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId
        ? { ...l, grid: l.grid.filter(p => p.id !== panelId) }
        : l
    ),
  })),

  hasPanelKind: (layoutId, kind) => {
    const layout = get().layoutPresets.find(l => l.id === layoutId);
    return !!layout?.grid.some(p => p.kind === kind);
  },

  setFocusedPanel: (panelId) => set({ focusedPanelId: panelId }),

  setPanelTimeframe: (layoutId, panelId, timeframe) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId
        ? {
            ...l,
            grid: l.grid.map((p): GridPanelConfig =>
              p.id === panelId && p.kind === 'chart' ? { ...p, timeframe } : p,
            ),
          }
        : l,
    ),
  })),

  setPanelChartType: (layoutId, panelId, chartType) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId
        ? {
            ...l,
            grid: l.grid.map((p): GridPanelConfig =>
              p.id === panelId && p.kind === 'chart' ? { ...p, chartType } : p,
            ),
          }
        : l,
    ),
  })),

  hydrate: (incoming) => set(state => ({ ...state, ...incoming })),

  getActiveTab: () => {
    const state = get();
    return state.symbolTabs.find(t => t.id === state.activeSymbolTabId);
  },

  getActiveLayout: () => {
    const state = get();
    return state.layoutPresets.find(l => l.id === state.activeLayoutId);
  },

  getFocusedPanel: () => {
    const state = get();
    const layout = get().getActiveLayout();
    if (!layout || !state.focusedPanelId) return undefined;
    return layout.grid.find(p => p.id === state.focusedPanelId);
  },
}));

let persistDebounce: ReturnType<typeof setTimeout> | null = null;
let isHydrated = false;

const persistLayout = (): void => {
  if (!isHydrated) return;
  if (persistDebounce) clearTimeout(persistDebounce);
  persistDebounce = setTimeout(() => {
    const { symbolTabs, activeSymbolTabId, activeLayoutId, layoutPresets } = useLayoutStore.getState();
    const chartLayers = useChartLayersStore.getState().flagsByPanelId;
    const data = JSON.stringify({ symbolTabs, activeSymbolTabId, activeLayoutId, layoutPresets, chartLayers, gridVersion: GRID_VERSION });
    trpc.layout.save.mutate({ data }).catch(() => {});
  }, 500);
};

useLayoutStore.subscribe(persistLayout);
useChartLayersStore.subscribe(persistLayout);

export const scalePosition = (pos: GridPosition, fx: number, fy: number): GridPosition => ({
  x: Math.round(pos.x * fx),
  y: Math.round(pos.y * fy),
  w: Math.round(pos.w * fx),
  h: Math.round(pos.h * fy),
});

const GRID_GRANULARITY_VERSION = 2;

export const migrateGridGranularity = (
  presets: LayoutPreset[],
  fromVersion: number,
): LayoutPreset[] => {
  if (fromVersion >= GRID_GRANULARITY_VERSION) return presets;
  // v1 → v2: cols 12 → 192 (×16 horizontal so column granularity matches
  // rowHeight 8 visually), rowHeight 30 → 8 (×4 vertical gives close visual
  // match — panels end up ~7% taller, imperceptible).
  const fx = 16;
  const fy = 4;
  return presets.map((preset) => ({
    ...preset,
    grid: preset.grid.map((panel) => ({
      ...panel,
      gridPosition: scalePosition(panel.gridPosition, fx, fy),
      ...(panel.savedGridPosition && {
        savedGridPosition: scalePosition(panel.savedGridPosition, fx, fy),
      }),
    })),
  }));
};

const MIN_ROWS_LEFT_BELOW_TICKET = 8;
const TICKET_HEIGHT_GRID_VERSION = 3;

const overlapsHorizontally = (a: GridPosition, b: GridPosition): boolean => a.x < b.x + b.w && b.x < a.x + a.w;

const growTicketInGrid = (grid: GridPanelConfig[]): GridPanelConfig[] => {
  const ticket = grid.find((panel) => panel.kind === 'ticket');
  if (!ticket || ticket.gridPosition.h >= TRADING_RAIL_ROWS.ticket) return grid;

  const ticketBottom = ticket.gridPosition.y + ticket.gridPosition.h;
  const below = grid.find((panel) => panel.id !== ticket.id
    && panel.gridPosition.y === ticketBottom
    && overlapsHorizontally(panel.gridPosition, ticket.gridPosition));
  const wanted = TRADING_RAIL_ROWS.ticket - ticket.gridPosition.h;
  const taken = below ? Math.max(0, Math.min(wanted, below.gridPosition.h - MIN_ROWS_LEFT_BELOW_TICKET)) : wanted;
  if (taken === 0) return grid;

  return grid.map((panel) => {
    if (panel.id === ticket.id) return { ...panel, gridPosition: { ...panel.gridPosition, h: panel.gridPosition.h + taken } };
    if (panel.id === below?.id) return { ...panel, gridPosition: { ...panel.gridPosition, y: panel.gridPosition.y + taken, h: panel.gridPosition.h - taken } };
    return panel;
  });
};

export const migrateTicketHeight = (presets: LayoutPreset[], fromVersion: number): LayoutPreset[] => {
  if (fromVersion >= TICKET_HEIGHT_GRID_VERSION) return presets;
  return presets.map((preset) => ({ ...preset, grid: growTicketInGrid(preset.grid) }));
};

const CONDITIONS_PANEL_KINDS = ['confluence', 'checklist'];

const isConditionsPanel = ({ kind }: GridPanelConfig): boolean => CONDITIONS_PANEL_KINDS.includes(kind);

const giveConditionsRowsToPortfolio = (grid: GridPanelConfig[]): GridPanelConfig[] => {
  const conditions = grid.find(isConditionsPanel);
  if (!conditions) return grid;

  const { x, w, h: freed } = conditions.gridPosition;
  const others = grid.filter((panel) => !isConditionsPanel(panel));
  const column = others.filter(({ gridPosition }) => gridPosition.x === x && gridPosition.w === w);
  const portfolio = column.find(({ kind }) => kind === 'portfolio');
  if (!portfolio) return others;

  const top = Math.min(portfolio.gridPosition.y, conditions.gridPosition.y);
  const bottom = Math.max(portfolio.gridPosition.y + portfolio.gridPosition.h, conditions.gridPosition.y + freed);
  const between = others.filter(({ gridPosition }) =>
    overlapsHorizontally(gridPosition, conditions.gridPosition) && gridPosition.y < bottom && gridPosition.y + gridPosition.h > top);
  if (between.some((panel) => !column.includes(panel))) return others;

  const stacked = [...between].sort((a, b) => a.gridPosition.y - b.gridPosition.y);
  const shortTicket = stacked.find(({ kind, gridPosition }) => kind === 'ticket' && gridPosition.h < TRADING_RAIL_ROWS.ticket);
  const ticketRows = shortTicket ? Math.min(freed, TRADING_RAIL_ROWS.ticket - shortTicket.gridPosition.h) : 0;
  const extraRows = new Map([[portfolio.id, freed - ticketRows], ...(shortTicket ? [[shortTicket.id, ticketRows] as const] : [])]);

  const moved = new Map<string, GridPosition>();
  let y = top;
  for (const { id, gridPosition } of stacked) {
    const h = gridPosition.h + (extraRows.get(id) ?? 0);
    moved.set(id, { ...gridPosition, y, h });
    y += h;
  }
  return others.map((panel) => ({ ...panel, gridPosition: moved.get(panel.id) ?? panel.gridPosition }));
};

export const removeConditionsPanel = (presets: LayoutPreset[]): LayoutPreset[] =>
  presets.map((preset) => ({ ...preset, grid: giveConditionsRowsToPortfolio(preset.grid) }));

const REMOVED_PANEL_KINDS = new Set<string>(['marketIndicators', 'autoTradingSetup']);
const REMOVED_LAYOUT = { name: 'Auto-Scalping', panelKind: 'autoTradingSetup' };

export const dropRemovedLayouts = (presets: LayoutPreset[]): LayoutPreset[] => {
  const kept = presets.filter(({ name, grid }) =>
    name !== REMOVED_LAYOUT.name || !grid.some((panel) => (panel.kind as string) === REMOVED_LAYOUT.panelKind));
  return kept.length > 0 ? kept : presets;
};

export const dropRemovedPanels = (presets: LayoutPreset[]): LayoutPreset[] =>
  presets.map((preset) => ({ ...preset, grid: preset.grid.filter(({ kind }) => !REMOVED_PANEL_KINDS.has(kind)) }));

export const hydrateLayoutStore = async (): Promise<void> => {
  try {
    const saved = await trpc.layout.get.query();

    if (saved?.symbolTabs || saved?.activeSymbolTabId || saved?.layoutPresets) {
      const savedVersion =
        typeof (saved as { gridVersion?: number }).gridVersion === 'number'
          ? (saved as { gridVersion: number }).gridVersion
          : 1;
      const migratedPresets = saved.layoutPresets
        ? removeConditionsPanel(migrateTicketHeight(dropRemovedPanels(migrateGridGranularity(dropRemovedLayouts(saved.layoutPresets), savedVersion)), savedVersion))
        : undefined;

      // v1.5 — `activeLayoutId` lifted from per-tab to top-level. If
      // the persisted state is from before the lift, fall back to the
      // active tab's old `activeLayoutId` so the user's last-seen
      // layout survives the upgrade.
      const persistedActiveLayoutId =
        (saved as { activeLayoutId?: string }).activeLayoutId
        ?? saved.symbolTabs?.find(
          (t: SymbolTab) => t.id === saved.activeSymbolTabId,
        )?.activeLayoutId;

      const isActiveLayoutGone = persistedActiveLayoutId !== undefined && migratedPresets !== undefined && !migratedPresets.some(({ id }) => id === persistedActiveLayoutId);
      const activeLayoutId = isActiveLayoutGone ? migratedPresets[0]?.id : persistedActiveLayoutId;

      useLayoutStore.getState().hydrate({
        ...(saved.symbolTabs && { symbolTabs: saved.symbolTabs }),
        ...(saved.activeSymbolTabId && { activeSymbolTabId: saved.activeSymbolTabId }),
        ...(activeLayoutId && { activeLayoutId }),
        ...(migratedPresets && { layoutPresets: migratedPresets }),
      });

      // Persisted chart-layer flags. Older snapshots used a
      // `(symbol, interval)` composite key; the current schema is
      // per-panelId. Drop any old-shape entries (keys that contain ':'
      // are the legacy composite). Existing per-panelId entries
      // (UUIDs, no colon) survive untouched.
      const persistedChartLayers = (saved as { chartLayers?: Record<string, unknown> }).chartLayers;
      if (persistedChartLayers && typeof persistedChartLayers === 'object') {
        const filtered: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(persistedChartLayers)) {
          if (!key.includes(':')) filtered[key] = value;
        }
        useChartLayersStore.setState({ flagsByPanelId: filtered as ReturnType<typeof useChartLayersStore.getState>['flagsByPanelId'] });
      }

      isHydrated = true;
      return;
    }

    const chartPrefs = usePreferencesStore.getState().chart;
    const savedSymbol = chartPrefs['symbol'] as string | undefined;
    const savedMarketType = chartPrefs['marketType'] as MarketType | undefined;

    if (savedSymbol) {
      useLayoutStore.getState().updateTabSymbol(
        'default',
        savedSymbol,
        savedMarketType ?? 'FUTURES',
      );
    }
    isHydrated = true;
  } catch (e) {
    // Don't unlock persistence — if the layout query failed (backend down,
    // session not yet established, etc.), allowing writes would let the
    // default in-memory state overwrite the user's saved layouts on the
    // next state change. Stay locked; user changes are lost in this session
    // but the persisted layout is protected.
    console.warn('layoutStore hydrate failed; persistence remains locked', e);
  }
};
