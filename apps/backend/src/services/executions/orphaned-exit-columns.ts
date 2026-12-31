import type { NewTradeExecution } from '../../db/schema';
import type { OrphanedExecutionExit } from './orphaned-execution-exit';

interface ExitOrigin {
  exitSource: 'SYNC' | 'AUDIT';
  exitReason: string;
}

const whenPositive = (amount: number): string | null => (amount > 0 ? amount.toString() : null);
const unlessZero = (amount: number): string | null => (amount !== 0 ? amount.toString() : null);

export const closingColumnsOfOrphan = (exit: OrphanedExecutionExit, { exitSource, exitReason }: ExitOrigin): Partial<NewTradeExecution> => ({
  status: 'closed',
  exitSource,
  exitReason,
  exitPrice: whenPositive(exit.exitPrice),
  pnl: unlessZero(exit.pnl),
  pnlPercent: unlessZero(exit.pnlPercent),
  fees: whenPositive(exit.totalFees),
  entryFee: whenPositive(exit.entryFee),
  commissionAsset: exit.entryFeeAsset,
  exitFee: whenPositive(exit.exitFee),
  stopLossAlgoId: null,
  stopLossOrderId: null,
  takeProfitAlgoId: null,
  takeProfitOrderId: null,
  closedAt: new Date(),
  updatedAt: new Date(),
});
