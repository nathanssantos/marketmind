import type { PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../db/schema';
import { resolveOrphanedExecutionExit, type OrphanedExecutionExit } from './orphaned-execution-exit';
import { cancelAllProtectionOrders } from './protection-orders';
import { buildPositionAlreadyClosedNotification } from './user-stream/emit-position-toast';
import { closeExecutionAndBroadcast } from './wallet-broadcast';
import { syncAndBroadcastLiveWalletSnapshot, type WalletSnapshot } from './wallet-snapshot';
import { getWebSocketService } from './websocket';

interface GonePosition {
  wallet: Wallet;
  client: USDMClient;
  symbol: string;
  side?: PositionSide;
  signal?: AbortSignal;
}

interface TradeWithExit {
  execution: TradeExecution;
  exit: OrphanedExecutionExit;
}

export interface TradesClosedFromExchangeExit {
  trades: TradeWithExit[];
  walletSnapshot: WalletSnapshot | null;
}

const bookExit = async ({ execution, exit }: TradeWithExit, wallet: Wallet): Promise<boolean> => {
  const { closed } = await closeExecutionAndBroadcast(execution, {
    exitPrice: exit.exitPrice,
    exitReason: 'ORPHANED_POSITION',
    exitSource: 'EXCHANGE_SYNC',
    pnl: exit.pnl,
    pnlPercent: exit.pnlPercent,
    fees: exit.totalFees,
    entryFee: exit.entryFee,
    ...(exit.entryFeeAsset ? { commissionAsset: exit.entryFeeAsset } : {}),
    exitFee: exit.exitFee,
  }, { exchangeReportsBalance: true });
  if (!closed) return false;

  await cancelAllProtectionOrders({
    wallet,
    symbol: execution.symbol,
    marketType: 'FUTURES',
    stopLossAlgoId: execution.stopLossAlgoId,
    stopLossOrderId: execution.stopLossOrderId,
    takeProfitAlgoId: execution.takeProfitAlgoId,
    takeProfitOrderId: execution.takeProfitOrderId,
  });
  return true;
};

export const closeTradesOfGonePosition = async ({ wallet, client, symbol, side, signal }: GonePosition): Promise<TradesClosedFromExchangeExit | null> => {
  const openTrades = await db
    .select()
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, wallet.id),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
      ...(side ? [eq(tradeExecutions.side, side)] : []),
    ));
  if (openTrades.length === 0) return null;

  const trades = await Promise.all(
    openTrades.map(async (execution) => ({ execution, exit: await resolveOrphanedExecutionExit(client, execution) })),
  );
  if (trades.some(({ exit }) => exit.exitPrice <= 0)) return null;

  let bookedHere = false;
  for (const trade of trades) {
    signal?.throwIfAborted();
    bookedHere = (await bookExit(trade, wallet)) || bookedHere;
  }

  const walletSnapshot = await syncAndBroadcastLiveWalletSnapshot({ db }, wallet, client);
  if (bookedHere) getWebSocketService()?.emitNotification(wallet.id, buildPositionAlreadyClosedNotification(symbol));

  return { trades, walletSnapshot };
};
