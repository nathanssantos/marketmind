import {
  SCREEN_ROWS,
  TRADING_RAIL_ROWS,
  type ChartPanelConfig,
  type GridPanelConfig,
  type GridPosition,
  type NamedPanelConfig,
  type PanelKind,
} from '@shared/types/layout';

const RADIX = 36;
const RANDOM_PART = { start: 2, end: 8 } as const;

export const generateId = (): string =>
  `${Date.now()}-${Math.random().toString(RADIX).slice(RANDOM_PART.start, RANDOM_PART.end)}`;

export const createChartPanel = (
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

export const createNamedPanel = (
  kind: Exclude<PanelKind, 'chart'>,
  gridPosition: GridPosition,
): NamedPanelConfig => ({
  id: generateId(),
  kind,
  gridPosition,
  windowState: 'normal',
});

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
  defaultName: string;
  buildGrid: () => GridPanelConfig[];
}

const buildTradingGrid = (
  primary: string,
  secondary: string,
  tertiary: string,
): GridPanelConfig[] => [
  createChartPanel(primary, { x: 0, y: 0, w: 122, h: SCREEN_ROWS }),
  createChartPanel(secondary, { x: 122, y: 0, w: 37, h: 44 }),
  createChartPanel(tertiary, { x: 122, y: 44, w: 37, h: 38 }),
  createNamedPanel('portfolio', { x: 159, y: 0, w: 33, h: TRADING_RAIL_ROWS.portfolio }),
  createNamedPanel('ticket', { x: 159, y: TRADING_RAIL_ROWS.portfolio, w: 33, h: TRADING_RAIL_ROWS.ticket }),
  createNamedPanel('positions', { x: 0, y: SCREEN_ROWS, w: 96, h: 32 }),
  createNamedPanel('orders', { x: 96, y: SCREEN_ROWS, w: 96, h: 32 }),
];

export const LAYOUT_TEMPLATES: LayoutTemplate[] = [
  {
    key: 'empty',
    defaultName: 'Empty',
    buildGrid: () => [createChartPanel('1h', { x: 0, y: 0, w: 192, h: SCREEN_ROWS })],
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
      createChartPanel('15m', { x: 0, y: 0, w: 122, h: SCREEN_ROWS }),
      createChartPanel('1h', { x: 122, y: 0, w: 37, h: 44 }),
      createChartPanel('4h', { x: 122, y: 44, w: 37, h: 38 }),
      createNamedPanel('portfolio', { x: 159, y: 0, w: 33, h: 35 }),
      createNamedPanel('watchers', { x: 159, y: 35, w: 33, h: 47 }),
      createNamedPanel('positions', { x: 0, y: SCREEN_ROWS, w: 96, h: 32 }),
      createNamedPanel('orders', { x: 96, y: SCREEN_ROWS, w: 96, h: 32 }),
    ],
  },
  {
    key: 'marketIndicators',
    defaultName: 'Market Indicators',
    buildGrid: () => [
      createNamedPanel('marketFearGreed', { x: 0, y: 0, w: 48, h: 38 }),
      createNamedPanel('marketBtcDominance', { x: 48, y: 0, w: 48, h: 38 }),
      createNamedPanel('marketMvrv', { x: 96, y: 0, w: 48, h: 38 }),
      createNamedPanel('marketProductionCost', { x: 144, y: 0, w: 48, h: 38 }),
      createNamedPanel('marketOpenInterest', { x: 0, y: 38, w: 48, h: 38 }),
      createNamedPanel('marketLongShort', { x: 48, y: 38, w: 48, h: 38 }),
      createNamedPanel('marketAltcoinSeason', { x: 96, y: 38, w: 48, h: 38 }),
      createNamedPanel('marketAdx', { x: 144, y: 38, w: 48, h: 38 }),
      createNamedPanel('marketOrderBook', { x: 0, y: 76, w: 96, h: 38 }),
      createNamedPanel('marketFundingRates', { x: 96, y: 76, w: 96, h: 38 }),
    ],
  },
];

export const getTemplate = (key: LayoutTemplateKey): LayoutTemplate => {
  const template = LAYOUT_TEMPLATES.find((candidate) => candidate.key === key);
  if (!template) throw new Error(`Unknown layout template: ${key}`);
  return template;
};
