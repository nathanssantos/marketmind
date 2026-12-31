import type { MarketType } from '@marketmind/types';
import type { TradeExecution, Wallet } from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { createBinanceFuturesClient } from '../../../services/binance/binance-futures-client';
import { cancelAllProtectionOrders } from '../../../services/protection/protection-orders';
import { storedProtectionOrdersOf } from '../../../services/user-stream/cancel-exchange-orders';
import { cancelOrdersAfterClose } from '../../../services/user-stream/orders-after-close';
import { serializeError } from '../../../utils/errors';

export const cancelProtectionOfClosedTrades = async (wallet: Wallet, trades: TradeExecution[]): Promise<void> => {
  const [firstTrade] = trades;
  if (!firstTrade) return;
  const { walletId, symbol } = firstTrade;
  try {
    await cancelOrdersAfterClose({
      apiClient: createBinanceFuturesClient(wallet),
      walletId,
      symbol,
      orders: trades.flatMap(storedProtectionOrdersOf),
      closedEntryIds: trades.map(({ id }) => id),
      isCloseConfirmed: true,
      quickAttempts: 1,
    });
  } catch (error) {
    logger.error({ walletId, symbol, error: serializeError(error) }, 'Protection orders of the closed trades not cancelled');
  }
};

export const cancelProtectionOfEachTrade = async (wallet: Wallet, trades: TradeExecution[], marketType: MarketType): Promise<void> => {
  await Promise.allSettled(
    trades.map(({ symbol, stopLossAlgoId, stopLossOrderId, takeProfitAlgoId, takeProfitOrderId }) =>
      cancelAllProtectionOrders({ wallet, symbol, marketType, stopLossAlgoId, stopLossOrderId, takeProfitAlgoId, takeProfitOrderId })),
  );
};
