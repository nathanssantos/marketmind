export type ChartType = 'kline' | 'line';

export interface Viewport {
  start: number;
  end: number;
  klineWidth: number;
  klineSpacing: number;
}
