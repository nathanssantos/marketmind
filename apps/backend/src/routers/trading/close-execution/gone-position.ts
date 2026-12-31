import type { TradeExecution, Wallet } from '../../../db/schema';
import { getFuturesClient } from '../../../exchange';
import { logger } from '../../../logging/logger';
import { isReduceOnlyRejected } from '../../../services/binance/binance-errors';
import { createBinanceFuturesClient } from '../../../services/binance/binance-futures-client';
import { closeTradesOfGonePosition, type TradesClosedFromExchangeExit } from '../../../services/position-sync/position-already-closed';
import { holdsSide } from '../../../services/trading/position-to-close';
import { serializeError } from '../../../utils/errors';

export const closeGoneTrades = (wallet: Wallet, execution: TradeExecution): Promise<TradesClosedFromExchangeExit | null> =>
  closeTradesOfGonePosition({
    wallet,
    client: createBinanceFuturesClient(wallet),
    symbol: execution.symbol,
    side: execution.side,
  });

const closeTradesIfPositionIsGone = async (wallet: Wallet, execution: TradeExecution): Promise<TradesClosedFromExchangeExit | null> => {
  const position = await getFuturesClient(wallet).getPosition(execution.symbol);
  return holdsSide(position, execution.side) ? null : closeGoneTrades(wallet, execution);
};

export const closeTradesWhenTheCloseWasRefused = async (wallet: Wallet, execution: TradeExecution, error: unknown): Promise<TradesClosedFromExchangeExit | null> => {
  if (!isReduceOnlyRejected(error)) return null;
  try {
    return await closeTradesIfPositionIsGone(wallet, execution);
  } catch (readError) {
    logger.warn({ executionId: execution.id, error: serializeError(readError) }, 'Could not confirm on the exchange that the position is gone');
    return null;
  }
};
