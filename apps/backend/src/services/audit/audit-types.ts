import { generateIdSuffix } from '../../utils/id';
import type { FuturesOrder, FuturesPosition } from '@marketmind/types';
import type { wallets, tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrder } from '../binance/binance-futures-client';
import type { createBinanceFuturesClient } from '../binance/binance-futures-client';
import type { ReducedPosition } from '../order-sync/order-sync-reduced-positions';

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

type WalletRecord = typeof wallets.$inferSelect;
export type TradeExecutionRecord = typeof tradeExecutions.$inferSelect;

export interface ExchangePosition {
  symbol: string;
  positionAmt: string | number;
  entryPrice: string | number;
  leverage?: number;
}

export interface AuditContext {
  wallet: WalletRecord;
  dryRun: boolean;
  summary: AuditSummary;
  client: ReturnType<typeof createBinanceFuturesClient>;
  readStartedAt: number;
  dbOpenExecutions: TradeExecutionRecord[];
  dbPendingExecutions: TradeExecutionRecord[];
  exchangePositionsBySymbol: Map<string, ExchangePosition>;
  positions: FuturesPosition[];
  openOrderIds: Set<string>;
  openAlgoOrderIds: Set<string>;
  openOrders: FuturesOrder[];
  openAlgoOrders: FuturesAlgoOrder[];
  linkedAlgoIds: Set<string>;
  reducedPositions: ReducedPosition[];
  accountInfo: { totalWalletBalance: string; availableBalance: string };
  feesCap?: number;
  feesDays?: number;
  feesRateMs?: number;
}

export function generateExecutionId(): string {
  return `exec-audit-${Date.now()}-${generateIdSuffix()}`;
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
