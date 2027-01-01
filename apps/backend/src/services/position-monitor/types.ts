import type { ExitReason, PositionSide } from '@marketmind/types';
import { AUTO_TRADING_LIQUIDATION } from '../../constants';

export const LIQUIDATION_THRESHOLDS = {
  WARNING: AUTO_TRADING_LIQUIDATION.WARNING_THRESHOLD,
  DANGER: AUTO_TRADING_LIQUIDATION.DANGER_THRESHOLD,
  CRITICAL: AUTO_TRADING_LIQUIDATION.CRITICAL_THRESHOLD,
} as const;

export type AutomaticExitReason = Extract<ExitReason, 'STOP_LOSS' | 'TAKE_PROFIT' | 'EXIT_SIGNAL' | 'MAX_BARS'>;

export type ProtectionExitReason = Extract<AutomaticExitReason, 'STOP_LOSS' | 'TAKE_PROFIT'>;

export type LiquidationAlertLevel = 'warning' | 'danger' | 'critical';

export type LiquidationRiskLevel = 'safe' | LiquidationAlertLevel;

export interface LiquidationRiskCheck {
  executionId: string;
  symbol: string;
  side: PositionSide;
  markPrice: number;
  liquidationPrice: number;
  distancePercent: number;
  riskLevel: LiquidationRiskLevel;
}

export interface PositionCheckResult {
  executionId: string;
  symbol: string;
  action: ProtectionExitReason | 'NONE';
  currentPrice: number;
  triggerPrice?: number;
}
