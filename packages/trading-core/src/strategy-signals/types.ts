import type { PositionSide } from '@marketmind/types';

export type NativeStrategyId = 'strong-candle-breakout' | 'three-candle-momentum';

export type StrategySignalExitReason = 'stop' | 'target' | 'time' | 'signal';

export interface SignalCandle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface StrategySignal {
  id: string;
  strategyId: string;
  direction: PositionSide;
  signalTime: number;
  entryTime: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number | null;
  exitTime: number | null;
  exitPrice: number | null;
  exitReason: StrategySignalExitReason | null;
  resultR: number | null;
}

export interface ArmingLevel {
  strategyId: string;
  direction: PositionSide;
  closePrice: number;
}

export interface SignalLevels {
  index: number;
  stopLoss: number;
  takeProfit: number | null;
}

export interface DirectedSignalLevels extends SignalLevels {
  direction: PositionSide;
}

export interface StrategySignalsResult {
  signals: StrategySignal[];
  arming: ArmingLevel[];
}
