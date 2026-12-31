import type { PositionSide } from './direction';
import type { TriggerCandleSnapshot, TriggerIndicatorValues } from './strategyVisualization';

export type SetupDirection = PositionSide;

type SetupSpecificData = Record<string, unknown>;

export type ExitReason =
  | 'TRAILING_STOP'
  | 'TAKE_PROFIT'
  | 'STOP_LOSS'
  | 'END_OF_PERIOD'
  | 'MAX_BARS'
  | 'EXIT_SIGNAL';

export interface FibonacciProjectionData {
  swingLow: { price: number; index: number; timestamp: number };
  swingHigh: { price: number; index: number; timestamp: number };
  levels: { level: number; price: number; label: string }[];
  range: number;
  primaryLevel: number;
}

export interface TradingSetup {
  id: string;
  type: string;
  direction: SetupDirection;
  openTime: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  riskRewardRatio: number;
  confidence: number;
  volumeConfirmation: boolean;
  indicatorConfluence: number;
  klineIndex: number;
  setupData: SetupSpecificData;
  visible: boolean;
  source: 'algorithm';
  label?: string;
  entryOrderType?: 'MARKET' | 'LIMIT';
  limitEntryPrice?: number;
  triggerKlineIndex?: number;
  triggerCandleData?: TriggerCandleSnapshot[];
  triggerIndicatorValues?: TriggerIndicatorValues;
  fibonacciProjection?: FibonacciProjectionData;
  atr?: number;
}

export interface PivotPoint {
  index: number;
  openTime: number;
  price: number;
  type: 'high' | 'low';
}


