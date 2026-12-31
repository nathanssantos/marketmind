import { formatCompactNumber } from '../../../utils/compactNumber';

export const POPULAR_FUNDING_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'];

export const TOOLTIP_STYLE = {
  backgroundColor: 'var(--chakra-colors-bg-muted)',
  border: '1px solid var(--chakra-colors-border)',
  borderRadius: '6px',
  fontSize: '11px',
} as const;

export const CHART_MARGIN = { top: 5, right: 5, left: 5, bottom: 5 };

export interface TooltipPayload { payload?: { timestamp?: number } }

export const formatTooltipDate = (_: unknown, payload: readonly TooltipPayload[]): string => {
  const timestamp = payload[0]?.payload?.timestamp;
  return timestamp ? new Date(timestamp).toLocaleDateString() : '';
};

export const formatFundingRate = (rate: number | null): string => {
  if (rate === null) return '-';
  return `${(rate * 100).toFixed(4)}%`;
};

export const formatLargeNumber = (num: number): string =>
  formatCompactNumber(num, { decimals: 2, decimalsBelowThousand: 2 });

export interface FearGreedLevel {
  max: number;
  labelKey: string;
  color: string;
}

const EXTREME_GREED: FearGreedLevel = { max: 100, labelKey: 'marketSidebar.fearGreed.extremeGreed', color: 'green' };

export const FEAR_GREED_LEVELS: readonly FearGreedLevel[] = [
  { max: 25, labelKey: 'marketSidebar.fearGreed.extremeFear', color: 'red' },
  { max: 45, labelKey: 'marketSidebar.fearGreed.fear', color: 'orange' },
  { max: 55, labelKey: 'marketSidebar.fearGreed.neutral', color: 'gray' },
  { max: 75, labelKey: 'marketSidebar.fearGreed.greed', color: 'green' },
  EXTREME_GREED,
] as const;

export const getFearGreedLevel = (value: number): FearGreedLevel =>
  FEAR_GREED_LEVELS.find(({ max }) => value <= max) ?? EXTREME_GREED;

export const getFearGreedColor = (value: number): string => getFearGreedLevel(value).color;

export const getAltSeasonColor = (seasonType: string): string => {
  if (seasonType === 'ALT_SEASON') return 'green';
  if (seasonType === 'BTC_SEASON') return 'orange';
  return 'gray';
};

export const ADX_TREND_THRESHOLD = 25;
const ADX_WEAK_TREND_THRESHOLD = 20;

export const getAdxColor = (adx: number | null): string => {
  if (adx === null) return 'gray';
  if (adx >= ADX_TREND_THRESHOLD) return 'green';
  if (adx >= ADX_WEAK_TREND_THRESHOLD) return 'yellow';
  return 'red';
};

export const getOrderBookPressureColor = (pressure: string): string => {
  if (pressure === 'BUYING') return 'green';
  if (pressure === 'SELLING') return 'red';
  return 'gray';
};

export const MVRV_OVERHEATED = 3.5;

export const getMvrvColor = (value: number | null): string => {
  if (value === null) return 'gray';
  if (value >= MVRV_OVERHEATED) return 'red';
  if (value >= 1) return 'green';
  return 'blue';
};

export const formatUsd = (value: number): string => {
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
};
