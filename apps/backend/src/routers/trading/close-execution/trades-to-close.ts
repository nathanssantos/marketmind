import type { MarketType } from '@marketmind/types';
import { asc } from 'drizzle-orm';
import type { DatabaseType } from '../../../db/client';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../../db/schema';
import { isOpenOnSide } from '../../../services/executions/open-executions';
import { isLiveBinanceFuturesWallet } from '../../../services/wallets/wallet-snapshot';

export interface CloseRequest {
  db: DatabaseType;
  userId: string;
  wallet: Wallet;
  execution: TradeExecution;
}

export interface TradesToClose extends CloseRequest {
  trades: TradeExecution[];
  storedQuantity: number;
  leverage: number;
  marketType: MarketType;
  closesTheExchangeSize: boolean;
}

export const readTradesToClose = async (request: CloseRequest): Promise<TradesToClose> => {
  const { db, wallet, execution } = request;
  const { walletId, symbol, side } = execution;
  const isFutures = execution.marketType === 'FUTURES';
  const siblings = isFutures
    ? await db
        .select()
        .from(tradeExecutions)
        .where(isOpenOnSide({ walletId, symbol, side, marketType: 'FUTURES' }))
        .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.id))
    : [];
  const trades = siblings.length > 0 ? siblings : [execution];

  return {
    ...request,
    trades,
    storedQuantity: trades.reduce((sum, { quantity }) => sum + parseFloat(quantity), 0),
    leverage: execution.leverage ?? 1,
    marketType: isFutures ? 'FUTURES' : 'SPOT',
    closesTheExchangeSize: isFutures && isLiveBinanceFuturesWallet(wallet),
  };
};
