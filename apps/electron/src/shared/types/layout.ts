import type { MarketType } from '@marketmind/types';

export type ChartType = 'kline' | 'line';

export type PanelWindowState = 'normal' | 'minimized' | 'maximized';

export interface GridPosition {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PanelKind =
  | 'chart'
  | 'ticket'
  | 'orders'
  | 'portfolio'
  | 'positions'
  | 'marketFearGreed'
  | 'marketBtcDominance'
  | 'marketMvrv'
  | 'marketProductionCost'
  | 'marketOpenInterest'
  | 'marketLongShort'
  | 'marketAltcoinSeason'
  | 'marketAdx'
  | 'marketOrderBook'
  | 'marketFundingRates'
  | 'watchers'
  | 'autoTradingActivity'
  | 'orderBook'
  | 'orderFlowMetrics';

interface BaseGridPanel {
  id: string;
  gridPosition: GridPosition;
  windowState: PanelWindowState;
  savedGridPosition?: GridPosition;
}

export interface ChartPanelConfig extends BaseGridPanel {
  kind: 'chart';
  timeframe: string;
  chartType: ChartType;
}

export interface NamedPanelConfig extends BaseGridPanel {
  kind: Exclude<PanelKind, 'chart'>;
}

export type GridPanelConfig = ChartPanelConfig | NamedPanelConfig;

export const isChartPanel = (panel: GridPanelConfig): panel is ChartPanelConfig =>
  panel.kind === 'chart';

export interface LayoutPreset {
  id: string;
  name: string;
  grid: GridPanelConfig[];
  order: number;
}

export interface SymbolTab {
  id: string;
  symbol: string;
  marketType: MarketType;
  activeLayoutId?: string;
  order: number;
}

export interface LayoutState {
  symbolTabs: SymbolTab[];
  activeSymbolTabId: string;
  activeLayoutId: string;
  layoutPresets: LayoutPreset[];
  focusedPanelId: string | null;
  gridEditMode: boolean;
}

export const DEFAULT_GRID_COLS = 192;
export const DEFAULT_ROW_HEIGHT = 8;
export const GRID_MARGIN: [number, number] = [4, 4];

export const TRADING_RAIL_ROWS = { portfolio: 55, ticket: 27 } as const;
export const GRID_CONTAINER_PADDING: [number, number] = [0, 0];

export const GRID_VERSION = 3;
