import { and, eq } from 'drizzle-orm';
import { tradeExecutions, type Position, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { closeExecutionAndBroadcast, incrementWalletBalanceAndBroadcast } from '../../services/wallets/wallet-broadcast';
import type { WalletSnapshot } from '../../services/wallets/wallet-snapshot';
import { notFound } from '../../utils/trpc-errors';
import { listTradesOfTheButton, type ClosedPosition, type PaperButtonRequest } from './button-request';
import {
  addToPaperBalance,
  cancelWaitingPaperOrders,
  markPaperPositionClosed,
  paperExitAt,
  readMarkPrice,
  readOpenPaperPosition,
  type PaperExit,
} from './paper-position';

const readOpenTrade = async ({ db, wallet }: PaperButtonRequest, { symbol }: Position): Promise<TradeExecution | undefined> => {
  const [trade] = await db
    .select()
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, wallet.id),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
    ))
    .limit(1);
  return trade;
};

const bookOnTheTrade = async (
  { wallet }: PaperButtonRequest,
  trade: TradeExecution,
  { exitPrice, netPnl, pnlPercent, totalFees }: PaperExit,
): Promise<WalletSnapshot> => {
  const { walletBalance } = await closeExecutionAndBroadcast(trade, {
    exitPrice,
    exitReason: 'MANUAL_CLOSE',
    exitSource: 'MANUAL',
    pnl: netPnl + parseFloat(trade.partialClosePnl ?? '0'),
    pnlPercent,
    fees: totalFees,
  });
  const fallbackBalance = wallet.currentBalance ?? '0';
  return {
    currentBalance: walletBalance?.currentBalance ?? fallbackBalance,
    totalWalletBalance: walletBalance?.totalWalletBalance ?? wallet.totalWalletBalance ?? fallbackBalance,
  };
};

const bookOnTheWallet = async ({ wallet }: PaperButtonRequest, { netPnl }: PaperExit): Promise<WalletSnapshot> => {
  const broadcast = await incrementWalletBalanceAndBroadcast(wallet.id, netPnl);
  const currentBalance = broadcast?.currentBalance ?? wallet.currentBalance ?? '0';
  return { currentBalance, totalWalletBalance: broadcast?.totalWalletBalance ?? currentBalance };
};

export const closePaperPosition = async (request: PaperButtonRequest): Promise<ClosedPosition> => {
  const { db, wallet, positionId } = request;
  const position = await readOpenPaperPosition(request);
  if (!position) throw notFound('Position');

  const exit = paperExitAt(await readMarkPrice(position.symbol), position);
  const { entryPrice, exitPrice, quantity, leverage, accumulatedFunding, grossPnl, totalFees, netPnl, pnlPercent } = exit;
  await markPaperPositionClosed(db, positionId, exit);

  const trade = await readOpenTrade(request, position);
  const walletSnapshot = await (trade ? bookOnTheTrade(request, trade, exit) : bookOnTheWallet(request, exit));

  logger.info({
    positionId,
    symbol: position.symbol,
    side: position.side,
    entryPrice,
    exitPrice,
    quantity,
    leverage,
    grossPnl: grossPnl.toFixed(4),
    fees: totalFees.toFixed(4),
    accumulatedFunding: accumulatedFunding.toFixed(4),
    netPnl: netPnl.toFixed(4),
    pnlPercent: pnlPercent.toFixed(2),
  }, 'Paper futures position closed with funding');

  return {
    success: true,
    positionId,
    pnl: netPnl,
    pnlPercent,
    accumulatedFunding,
    walletId: wallet.id,
    openExecutions: await listTradesOfTheButton(request),
    walletSnapshot,
  };
};

export const closePaperPositionAndCancelOrders = async (request: PaperButtonRequest): Promise<ClosedPosition> => {
  const { db, wallet, symbol, positionId } = request;
  await cancelWaitingPaperOrders(request);
  const position = await readOpenPaperPosition(request);
  if (!position) throw notFound('Position');

  const exit = paperExitAt(await readMarkPrice(position.symbol), position);
  const { netPnl, pnlPercent } = exit;
  const walletSnapshot = await db.transaction(async (tx) => {
    await markPaperPositionClosed(tx, positionId, exit);
    return addToPaperBalance(tx, request, netPnl);
  });

  logger.info({ positionId, symbol, netPnl: netPnl.toFixed(4) }, 'Paper position closed and orders cancelled');

  return { success: true, pnl: netPnl, pnlPercent, walletId: wallet.id, openExecutions: await listTradesOfTheButton(request), walletSnapshot };
};
