import type { PositionSide } from '@marketmind/types';
import type { DatabaseType } from '../../db/client';
import type { TradeExecution, Wallet } from '../../db/schema';
import { listOpenExecutions } from '../../services/executions/open-executions';
import type { WalletSnapshot } from '../../services/wallets/wallet-snapshot';

export interface ButtonRequest {
  db: DatabaseType;
  userId: string;
  wallet: Wallet;
  symbol: string;
}

export interface LiveButtonRequest extends ButtonRequest {
  turn: number;
}

export interface PaperButtonRequest extends ButtonRequest {
  positionId: string;
}

export interface AnswerToTheButton {
  success: boolean;
  walletId: string;
  openExecutions: TradeExecution[];
  walletSnapshot: WalletSnapshot | null;
}

export interface ClosedPosition extends AnswerToTheButton {
  orderId?: string | null;
  positionId?: string;
  pnl?: number;
  pnlPercent?: number;
  accumulatedFunding?: number;
}

export interface ReversedPosition extends AnswerToTheButton {
  newSide: PositionSide;
  closedPnl?: number;
  newPositionId?: string;
  closeOrderId?: string;
  openOrderId?: string;
}

export const listTradesOfTheButton = ({ db, userId, wallet }: ButtonRequest): Promise<TradeExecution[]> =>
  listOpenExecutions(db, { walletId: wallet.id, userId });
