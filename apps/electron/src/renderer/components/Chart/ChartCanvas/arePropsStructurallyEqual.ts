import type { ChartCanvasProps } from '../ChartCanvas';

const COMPARED_BY_IDENTITY = [
  'symbol',
  'marketType',
  'timeframe',
  'chartType',
  'width',
  'height',
  'advancedConfig',
  'onNearLeftEdge',
  'klineSource',
  'panelId',
] as const satisfies readonly (keyof ChartCanvasProps)[];

export const arePropsStructurallyEqual = (previous: ChartCanvasProps, next: ChartCanvasProps): boolean => {
  if (COMPARED_BY_IDENTITY.some((key) => previous[key] !== next[key])) return false;
  if (!previous.klineSource) return previous.klines === next.klines;
  return previous.klines.length === next.klines.length && previous.klines.at(-1)?.openTime === next.klines.at(-1)?.openTime;
};
