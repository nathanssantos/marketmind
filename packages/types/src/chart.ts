export type ChartType = 'kline' | 'line';


export interface ChartColors {
  bullish: string;
  bearish: string;
  volume: string;
  grid: string;
  background: string;
}

export interface Viewport {
  start: number;
  end: number;
  klineWidth: number;
  klineSpacing: number;
  width: number;
  height: number;
  priceMin: number;
  priceMax: number;
}
