import type { USDMClient } from 'binance';
import { calculatePnl } from '@marketmind/utils';
import type { TradeExecution } from '../../db/schema';
import { getAllTradeFeesForPosition } from '../binance/binance-futures-client';
import { quoteAssetOfFuturesSymbol, storedEntryFeeInQuoteAsset } from '../wallets/commission-in-quote-asset';

export interface OrphanedExecutionExit {
  exitPrice: number;
  pnl: number;
  pnlPercent: number;
  totalFees: number;
  entryFee: number;
  entryFeeAsset: string | null;
  exitFee: number;
}

const UNKNOWN_EXIT_PRICE = 0;

export const resolveOrphanedExecutionExit = async (
  client: USDMClient,
  execution: TradeExecution,
): Promise<OrphanedExecutionExit> => {
  const openedAt = execution.openedAt.getTime() || execution.createdAt.getTime() || Date.now();
  const exchangeFills = await getAllTradeFeesForPosition({
    client,
    symbol: execution.symbol,
    side: execution.side,
    openedAt,
    entryOrderId: execution.entryOrderId,
    exitOrderId: execution.exitOrderId,
  }).catch(() => null);

  if (!exchangeFills || exchangeFills.exitPrice <= 0) {
    return { exitPrice: UNKNOWN_EXIT_PRICE, pnl: 0, pnlPercent: 0, totalFees: 0, entryFee: parseFloat(execution.entryFee ?? '0'), entryFeeAsset: execution.commissionAsset, exitFee: 0 };
  }

  const storedEntryFee = storedEntryFeeInQuoteAsset(execution);
  const entryFee = storedEntryFee > 0 ? storedEntryFee : exchangeFills.entryFee;
  const exitFee = exchangeFills.exitFee > 0 ? exchangeFills.exitFee : 0;
  const pnlResult = calculatePnl({
    entryPrice: parseFloat(execution.entryPrice),
    exitPrice: exchangeFills.exitPrice,
    quantity: parseFloat(execution.quantity),
    side: execution.side,
    marketType: 'FUTURES',
    leverage: execution.leverage ?? 1,
    accumulatedFunding: parseFloat(execution.accumulatedFunding ?? '0'),
    entryFee,
    exitFee,
  });

  return {
    exitPrice: exchangeFills.exitPrice,
    pnl: pnlResult.netPnl + parseFloat(execution.partialClosePnl ?? '0'),
    pnlPercent: pnlResult.pnlPercent,
    totalFees: pnlResult.totalFees,
    entryFee,
    entryFeeAsset: quoteAssetOfFuturesSymbol(execution.symbol),
    exitFee,
  };
};
