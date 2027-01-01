import type { PositionSide } from '@marketmind/types';
import type { TradeExecution, Wallet } from '../../db/schema';
import { getFuturesClient, type IExchangeFuturesClient } from '../../exchange';
import { calculateGrossPnl, roundToDecimals } from '../../utils/formatters';
import { serializeError } from '../../utils/errors';
import { feeInQuoteAsset } from '../wallets/commission-in-quote-asset';
import { logger } from '../../logging/logger';

export interface FeeReconciliationResult {
  actualExitPrice: number;
  actualEntryFee: number;
  actualExitFee: number;
  actualFees: number;
  actualPnl: number;
  actualPnlPercent: number;
}

interface PnlInputs {
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  side: PositionSide;
  fees: number;
  accumulatedFunding: number;
}

export const recalcPnl = ({ entryPrice, exitPrice, quantity, side, fees, accumulatedFunding }: PnlInputs): { pnl: number; pnlPercent: number } => {
  const grossPnl = calculateGrossPnl(entryPrice, exitPrice, quantity, side);
  const pnl = roundToDecimals(grossPnl - fees + accumulatedFunding);
  const pnlPercentCalc = roundToDecimals(((exitPrice - entryPrice) / entryPrice) * 100, 4);
  const pnlPercent = side === 'LONG' ? pnlPercentCalc : -pnlPercentCalc;
  return { pnl, pnlPercent };
};

const readEntryFeeOnTheExchange = async (
  clientOf: () => IExchangeFuturesClient,
  { symbol, entryOrderId }: TradeExecution,
): Promise<number | null> => {
  if (!entryOrderId) return null;
  try {
    const fee = await clientOf().getOrderEntryFee(symbol, entryOrderId);
    return fee ? feeInQuoteAsset(symbol, { amount: fee.entryFee, asset: fee.commissionAsset }) : null;
  } catch {
    return null;
  }
};

interface FeeLookup {
  wallet: Wallet;
  execution: TradeExecution;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  accumulatedFunding: number;
  actualEntryFeeFromRecord: number;
  estimatedExitFee: number;
}

export const fetchActualFeesFromExchange = async ({
  wallet,
  execution,
  entryPrice,
  exitPrice,
  quantity,
  accumulatedFunding,
  actualEntryFeeFromRecord,
  estimatedExitFee,
}: FeeLookup): Promise<FeeReconciliationResult> => {
  const { id: executionId, symbol, side } = execution;
  const resultWith = (exit: { price: number; entryFee: number; exitFee: number; totalFees?: number }): FeeReconciliationResult => {
    const actualFees = exit.totalFees ?? exit.entryFee + exit.exitFee;
    const { pnl, pnlPercent } = recalcPnl({ entryPrice, exitPrice: exit.price, quantity, side, fees: actualFees, accumulatedFunding });
    return {
      actualExitPrice: exit.price,
      actualEntryFee: exit.entryFee,
      actualExitFee: exit.exitFee,
      actualFees,
      actualPnl: pnl,
      actualPnlPercent: pnlPercent,
    };
  };

  try {
    const client = getFuturesClient(wallet);
    const openedAt = execution.openedAt.getTime() || execution.createdAt.getTime();
    const allFees = await client.getAllTradeFeesForPosition({ symbol, side, openedAt });

    if (allFees) {
      const keepsStoredEntryFee = allFees.isEntryFeePartial && actualEntryFeeFromRecord > 0;
      const { actualPnlPercent, ...result } = resultWith({
        price: allFees.exitPrice || exitPrice,
        entryFee: keepsStoredEntryFee ? actualEntryFeeFromRecord : allFees.entryFee,
        exitFee: allFees.exitFee,
        totalFees: allFees.totalFees,
      });
      logger.info(
        { executionId, symbol, originalExitPrice: exitPrice, ...result, binanceRealizedPnl: allFees.realizedPnl },
        '[PositionMonitor] Fetched actual trade fees from Binance (entry + exit)'
      );
      return { ...result, actualPnlPercent };
    }

    const closingTrade = await client.getLastClosingTrade(symbol, side, openedAt);
    if (closingTrade) {
      const entryFee = actualEntryFeeFromRecord === 0
        ? await readEntryFeeOnTheExchange(() => client, execution) ?? actualEntryFeeFromRecord
        : actualEntryFeeFromRecord;
      const { actualPnlPercent, ...result } = resultWith({ price: closingTrade.price, entryFee, exitFee: closingTrade.commission });
      logger.info({ executionId, symbol, ...result }, '[PositionMonitor] Fetched exit fee from Binance (fallback)');
      return { ...result, actualPnlPercent };
    }
  } catch (fetchError) {
    logger.warn(
      { executionId, error: serializeError(fetchError) },
      '[PositionMonitor] Failed to fetch actual fees from Binance, using detected values'
    );
  }

  return resultWith({ price: exitPrice, entryFee: actualEntryFeeFromRecord, exitFee: estimatedExitFee });
};

export const fetchMissingEntryFee = async (
  wallet: Wallet,
  execution: TradeExecution,
  currentValues: {
    actualEntryFee: number;
    actualExitFee: number;
    actualExitPrice: number;
    accumulatedFunding: number;
    entryPrice: number;
    quantity: number;
  }
): Promise<{ actualEntryFee: number; actualFees: number; actualPnl: number }> => {
  const { actualExitFee, actualExitPrice, accumulatedFunding, entryPrice, quantity } = currentValues;
  const entryFeeOnTheExchange = await readEntryFeeOnTheExchange(() => getFuturesClient(wallet), execution);
  const actualEntryFee = entryFeeOnTheExchange ?? currentValues.actualEntryFee;
  const actualFees = actualEntryFee + actualExitFee;
  const { pnl: actualPnl } = recalcPnl({
    entryPrice,
    exitPrice: actualExitPrice,
    quantity,
    side: execution.side,
    fees: actualFees,
    accumulatedFunding,
  });

  if (entryFeeOnTheExchange !== null) {
    logger.info(
      { executionId: execution.id, symbol: execution.symbol, actualEntryFee, actualFees },
      '[PositionMonitor] Fetched missing entry fee from Binance'
    );
  }
  return { actualEntryFee, actualFees, actualPnl };
};
