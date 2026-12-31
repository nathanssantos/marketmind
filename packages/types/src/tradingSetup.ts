import type { PositionSide } from './direction';
import type { TriggerCandleSnapshot, TriggerIndicatorValues } from './strategyVisualization';

type BuiltinSetupType = 'bear-trap' | 'mean-reversion' | 'stochastic-double-touch';

export type SetupType = BuiltinSetupType | string;

export type SetupDirection = PositionSide;

type SetupSpecificData = Record<string, unknown>;

type SetupCancellationReason =
  | 'ema-reversal'
  | 'trend-broken'
  | 'structure-broken'
  | 'swing-lost'
  | 'pullback-exceeded'
  | 'failure-exceeded'
  | 'extreme-lost'
  | 'pattern-invalidated'
  | 'trap-invalidated'
  | 'breakout-failed'
  | 'retest-failed'
  | 'manual';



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
  type: SetupType;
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
  isCancelled?: boolean;
  cancelledAt?: number;
  cancellationReason?: SetupCancellationReason;
  isTriggered?: boolean;
  triggeredAt?: number;
  urgency?: 'immediate' | 'wait_for_pullback' | 'wait_for_confirmation';
  contextualFactors?: string[];
  positionSizeMultiplier?: number;
  entryOrderType?: 'MARKET' | 'LIMIT';
  limitEntryPrice?: number;
  expirationBars?: number;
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



export interface VolumeCluster {
  price: number;
  totalVolume: number;
  avgVolume: number;
  count: number;
}

