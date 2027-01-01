export interface TriggerCandleSnapshot {
  offset: number;
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TriggerIndicatorValues {
  ema9?: number;
  atr?: number;
  ema200?: number;
  rsi?: number;
  macdLine?: number;
  macdSignal?: number;
  adx?: number;
  plusDI?: number;
  minusDI?: number;
  supertrend?: number;
  parabolicSar?: number;
  ppo?: number;
  tema?: number;
  williamsR?: number;
  [key: string]: number | undefined;
}

export interface StrategyPerformanceStats {
  totalTrades: number;
  winRate: number;
  avgWinPercent: number;
  avgLossPercent: number;
  avgRiskReward: number;
  maxDrawdown: number;
  lastTradeAt?: string;
}

export interface StrategyVisualizationData {
  strategyId: string;
  strategyName: string;
  triggerKlineIndex: number;
  triggerOpenTime: number;
  patternCandles: TriggerCandleSnapshot[];
  indicatorValues: TriggerIndicatorValues;
  performance: StrategyPerformanceStats | null;
}

