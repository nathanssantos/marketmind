import type { FuturesOrder, PositionSide } from '@marketmind/types';
import type { wallets, tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrder } from '../binance-futures-client';
import type { createBinanceFuturesClient } from '../binance-futures-client';
import { canOnlyClosePosition, chooseProtectionOrder } from '../order-sync-matching';

export interface AuditSummary {
  walletId: string;
  fixed: number;
  warnings: string[];
  errors: string[];
  durationMs: number;
}

export type AuditCheck = 'positions' | 'pending' | 'protection' | 'fees' | 'balance';

export const ALL_AUDIT_CHECKS: AuditCheck[] = ['positions', 'pending', 'protection', 'fees', 'balance'];

export const FEES_DELTA_THRESHOLD = 0.01;
export const BALANCE_DELTA_THRESHOLD = 1.0;
export const FEES_AUDIT_CAP = 10;
export const FEES_AUDIT_DAYS = 3;
export const FEES_RATE_LIMIT_MS = 1500;
export const PENDING_GRACE_PERIOD_MS = 5 * 60 * 1000;

export type WalletRecord = typeof wallets.$inferSelect;
export type TradeExecutionRecord = typeof tradeExecutions.$inferSelect;

export interface AuditContext {
  wallet: WalletRecord;
  dryRun: boolean;
  summary: AuditSummary;
  client: ReturnType<typeof createBinanceFuturesClient>;
  dbOpenExecutions: TradeExecutionRecord[];
  dbPendingExecutions: TradeExecutionRecord[];
  exchangePositionsBySymbol: Map<string, { symbol: string; positionAmt: string | number; entryPrice: string | number; leverage?: number }>;
  openOrderIds: Set<string>;
  openAlgoOrderIds: Set<string>;
  openOrders: FuturesOrder[];
  openAlgoOrders: FuturesAlgoOrder[];
  linkedAlgoIds: Set<string>;
  accountInfo: { totalWalletBalance: string; availableBalance: string };
  /** Override the default trade cap for the fees check. */
  feesCap?: number;
  /** Override the default lookback window (days) for the fees check. */
  feesDays?: number;
  /**
   * Override the per-trade Binance throttle for the fees check (ms).
   * Defaults to FEES_RATE_LIMIT_MS (1500ms) which is intentionally
   * conservative so the auto-on-startup audit doesn't compete with the
   * live trading engine for /fapi/v1/userTrades capacity. Manual CLI
   * runs can safely drop this — Binance allows 2400 req/min on the
   * endpoint, so anything ≥ 100ms stays comfortably under the budget.
   */
  feesRateMs?: number;
}

export function generateExecutionId(): string {
  return `exec-audit-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function findProtectionOrders({ symbol, positionSide, openAlgoOrders, execution }: {
  symbol: string;
  positionSide: PositionSide;
  openAlgoOrders: FuturesAlgoOrder[];
  execution?: Pick<TradeExecutionRecord, 'quantity' | 'stopLoss' | 'takeProfit'>;
}): { slAlgoId: string | null; tpAlgoId: string | null } {
  const symbolAlgoOrders = openAlgoOrders.filter(
    (o) => o.symbol === symbol && canOnlyClosePosition(o, positionSide)
  );
  const slOrder = chooseProtectionOrder({
    orders: symbolAlgoOrders,
    type: 'STOP_MARKET',
    stored: execution && { quantity: execution.quantity, price: execution.stopLoss },
  });
  const tpOrder = chooseProtectionOrder({
    orders: symbolAlgoOrders,
    type: 'TAKE_PROFIT_MARKET',
    stored: execution && { quantity: execution.quantity, price: execution.takeProfit },
  });
  return {
    slAlgoId: slOrder?.algoId ?? null,
    tpAlgoId: tpOrder?.algoId ?? null,
  };
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
