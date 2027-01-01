import type { PanelKind } from '@shared/types/layout';
import type { ComponentType } from 'react';
import type { IconType } from 'react-icons';
import {
  LuActivity,
  LuBookOpen,
  LuChartCandlestick,
  LuClipboardList,
  LuListOrdered,
  LuPackage,
  LuRadar,
  LuTicket,
  LuWallet,
} from 'react-icons/lu';

export type PanelGroup = 'charts' | 'trading' | 'market' | 'autoTrading' | 'orderFlow';
type PanelCardinality = 'multi' | 'single';

export interface PanelDef {
  kind: PanelKind;
  group: PanelGroup;
  titleKey: string;
  icon: IconType;
  cardinality: PanelCardinality;
  shellMode: 'chart' | 'bare';
  defaultLayout: { w: number; h: number };
  load: () => Promise<{ default: ComponentType<PanelBodyProps> }>;
}

interface PanelBodyProps {
  panelId: string;
}

const TRADING_DEFAULT = { w: 64, h: 48 };
const MARKET_DEFAULT = { w: 64, h: 56 };
const AUTOTRADING_DEFAULT = { w: 80, h: 48 };
const CHART_DEFAULT = { w: 128, h: 64 };

const CHART_LOAD_UNUSED: PanelDef['load'] = () =>
  Promise.reject(new Error('chart panels render via <ChartGridPanel>, not the registry load'));

export const PANEL_REGISTRY: Record<PanelKind, PanelDef> = {
  chart: {
    kind: 'chart',
    group: 'charts',
    titleKey: 'panels.chart.title',
    icon: LuChartCandlestick,
    cardinality: 'multi',
    shellMode: 'chart',
    defaultLayout: CHART_DEFAULT,
    load: CHART_LOAD_UNUSED,
  },
  ticket: {
    kind: 'ticket',
    group: 'trading',
    titleKey: 'panels.ticket.title',
    icon: LuTicket,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: TRADING_DEFAULT,
    load: () =>
      import('@renderer/components/Trading/panels/TicketPanel').then((m) => ({
        default: m.TicketPanel,
      })),
  },
  orders: {
    kind: 'orders',
    group: 'trading',
    titleKey: 'panels.orders.title',
    icon: LuListOrdered,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: TRADING_DEFAULT,
    load: () =>
      import('@renderer/components/Trading/panels/OrdersPanel').then((m) => ({
        default: m.OrdersPanel,
      })),
  },
  portfolio: {
    kind: 'portfolio',
    group: 'trading',
    titleKey: 'panels.portfolio.title',
    icon: LuWallet,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: TRADING_DEFAULT,
    load: () =>
      import('@renderer/components/Trading/panels/PortfolioPanel').then((m) => ({
        default: m.PortfolioPanel,
      })),
  },
  positions: {
    kind: 'positions',
    group: 'trading',
    titleKey: 'panels.positions.title',
    icon: LuPackage,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: TRADING_DEFAULT,
    load: () =>
      import('@renderer/components/Trading/panels/PositionsPanel').then((m) => ({
        default: m.PositionsPanel,
      })),
  },
  marketFearGreed: {
    kind: 'marketFearGreed',
    group: 'market',
    titleKey: 'panels.marketFearGreed.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/FearGreedPanel').then((m) => ({
        default: m.FearGreedPanel,
      })),
  },
  marketBtcDominance: {
    kind: 'marketBtcDominance',
    group: 'market',
    titleKey: 'panels.marketBtcDominance.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/BtcDominancePanel').then((m) => ({
        default: m.BtcDominancePanel,
      })),
  },
  marketMvrv: {
    kind: 'marketMvrv',
    group: 'market',
    titleKey: 'panels.marketMvrv.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/MvrvPanel').then((m) => ({
        default: m.MvrvPanel,
      })),
  },
  marketProductionCost: {
    kind: 'marketProductionCost',
    group: 'market',
    titleKey: 'panels.marketProductionCost.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/ProductionCostPanel').then((m) => ({
        default: m.ProductionCostPanel,
      })),
  },
  marketOpenInterest: {
    kind: 'marketOpenInterest',
    group: 'market',
    titleKey: 'panels.marketOpenInterest.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/OpenInterestPanel').then((m) => ({
        default: m.OpenInterestPanel,
      })),
  },
  marketLongShort: {
    kind: 'marketLongShort',
    group: 'market',
    titleKey: 'panels.marketLongShort.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/LongShortPanel').then((m) => ({
        default: m.LongShortPanel,
      })),
  },
  marketAltcoinSeason: {
    kind: 'marketAltcoinSeason',
    group: 'market',
    titleKey: 'panels.marketAltcoinSeason.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/AltcoinSeasonPanel').then((m) => ({
        default: m.AltcoinSeasonPanel,
      })),
  },
  marketAdx: {
    kind: 'marketAdx',
    group: 'market',
    titleKey: 'panels.marketAdx.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/AdxPanel').then((m) => ({
        default: m.AdxPanel,
      })),
  },
  marketOrderBook: {
    kind: 'marketOrderBook',
    group: 'market',
    titleKey: 'panels.marketOrderBook.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/OrderBookAnalysisPanel').then((m) => ({
        default: m.OrderBookAnalysisPanel,
      })),
  },
  marketFundingRates: {
    kind: 'marketFundingRates',
    group: 'market',
    titleKey: 'panels.marketFundingRates.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: MARKET_DEFAULT,
    load: () =>
      import('@renderer/components/MarketSidebar/panels/individual/FundingRatesPanel').then((m) => ({
        default: m.FundingRatesPanel,
      })),
  },
  watchers: {
    kind: 'watchers',
    group: 'autoTrading',
    titleKey: 'panels.watchers.title',
    icon: LuRadar,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: AUTOTRADING_DEFAULT,
    load: () =>
      import('@renderer/components/AutoTrading/panels/WatchersPanel').then((m) => ({
        default: m.WatchersPanel,
      })),
  },
  autoTradingActivity: {
    kind: 'autoTradingActivity',
    group: 'autoTrading',
    titleKey: 'panels.autoTradingActivity.title',
    icon: LuClipboardList,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: AUTOTRADING_DEFAULT,
    load: () =>
      import('@renderer/components/AutoTrading/panels/AutoTradingActivityPanel').then((m) => ({
        default: m.AutoTradingActivityPanel,
      })),
  },
  orderBook: {
    kind: 'orderBook',
    group: 'orderFlow',
    titleKey: 'panels.orderBook.title',
    icon: LuBookOpen,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: AUTOTRADING_DEFAULT,
    load: () =>
      import('@renderer/components/OrderFlow/panels/OrderBookPanel').then((m) => ({
        default: m.OrderBookPanel,
      })),
  },
  orderFlowMetrics: {
    kind: 'orderFlowMetrics',
    group: 'orderFlow',
    titleKey: 'panels.orderFlowMetrics.title',
    icon: LuActivity,
    cardinality: 'single',
    shellMode: 'bare',
    defaultLayout: AUTOTRADING_DEFAULT,
    load: () =>
      import('@renderer/components/OrderFlow/panels/OrderFlowMetricsPanel').then((m) => ({
        default: m.OrderFlowMetricsPanel,
      })),
  },
};

export const PANEL_GROUP_ORDER: PanelGroup[] = ['charts', 'trading', 'market', 'autoTrading', 'orderFlow'];

export const PANEL_GROUP_LABEL_KEYS: Record<PanelGroup, string> = {
  charts: 'panels.groups.charts',
  trading: 'panels.groups.trading',
  market: 'panels.groups.market',
  autoTrading: 'panels.groups.autoTrading',
  orderFlow: 'panels.groups.orderFlow',
};

export const getPanelDefSafe = (kind: string): PanelDef | undefined =>
  (PANEL_REGISTRY as Partial<Record<string, PanelDef>>)[kind];

export const getPanelDef = (kind: PanelKind): PanelDef => {
  const def = getPanelDefSafe(kind);
  if (!def) throw new Error(`Unknown panel kind: ${kind}`);
  return def;
};

export const groupedPanelDefs = (): { group: PanelGroup; defs: PanelDef[] }[] =>
  PANEL_GROUP_ORDER.map((group) => ({
    group,
    defs: Object.values(PANEL_REGISTRY).filter((def) => def.group === group),
  }));
