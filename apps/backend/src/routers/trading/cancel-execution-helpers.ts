import type { TradeExecution, Wallet } from '../../db/schema';
import { getFuturesClient, getSpotClient } from '../../exchange';
import { isOrderNotFound } from '../../services/binance/binance-errors';
import { cancelFuturesAlgoOrder, createBinanceFuturesClient } from '../../services/binance/binance-futures-client';
import { cancelAllProtectionOrders } from '../../services/protection/protection-orders';
import { logger } from '../../logging/logger';
import { cancelLiveConditionalEntry } from '../../services/trading/cancel-live-conditional-entry';
import { storedProtectionOrdersOf } from '../../services/user-stream/cancel-exchange-orders';
import { cancelOrdersAfterClose } from '../../services/user-stream/orders-after-close';
import { isLiveBinanceFuturesWallet } from '../../services/wallets/wallet-snapshot';
import { serializeError } from '../../utils/errors';
import { errorOfTheExchange } from '../../services/binance/binance-error-handler';

const isConditionalEntry = ({ entryOrderType }: TradeExecution): boolean =>
  entryOrderType === 'STOP_MARKET' || entryOrderType === 'TAKE_PROFIT_MARKET';

const cancelFuturesEntryOrder = async (execution: TradeExecution, wallet: Wallet, orderId: string): Promise<void> => {
  const { symbol } = execution;
  const isConditional = isConditionalEntry(execution);
  if (isConditional && execution.status === 'pending') return cancelLiveConditionalEntry({ wallet, symbol, orderId });

  try {
    if (isConditional) {
      await cancelFuturesAlgoOrder(createBinanceFuturesClient(wallet), orderId);
    } else {
      await getFuturesClient(wallet).cancelOrder(symbol, orderId);
    }
    logger.info({ orderId, symbol }, 'Cancelled entry order during execution cancel');
  } catch (error) {
    if (execution.status === 'pending' && !isOrderNotFound(error)) throw errorOfTheExchange(error);
    logger.warn({ orderId, symbol, error: serializeError(error) }, 'Failed to cancel entry order (may already be filled/cancelled)');
  }
};

export const cancelFuturesExecutionOrders = async (
  execution: TradeExecution,
  wallet: Wallet,
): Promise<void> => {
  if (execution.entryOrderId) await cancelFuturesEntryOrder(execution, wallet, execution.entryOrderId);

  if (isLiveBinanceFuturesWallet(wallet)) {
    const { id, walletId, symbol } = execution;
    return cancelOrdersAfterClose({
      apiClient: createBinanceFuturesClient(wallet),
      walletId,
      symbol,
      orders: storedProtectionOrdersOf(execution),
      closedEntryIds: [id],
      isCloseConfirmed: false,
      quickAttempts: 1,
    });
  }

  await cancelAllProtectionOrders({
    wallet,
    symbol: execution.symbol,
    marketType: 'FUTURES',
    stopLossAlgoId: execution.stopLossAlgoId,
    stopLossOrderId: execution.stopLossOrderId,
    takeProfitAlgoId: execution.takeProfitAlgoId,
    takeProfitOrderId: execution.takeProfitOrderId,
  });
};

export const cancelSpotExecutionOrders = async (
  execution: TradeExecution,
  wallet: Wallet,
): Promise<void> => {
  const client = getSpotClient(wallet);

  const orderIdsToCancel = [
    execution.entryOrderId,
    execution.stopLossOrderId,
    execution.takeProfitOrderId,
  ].filter((id): id is string => id !== null);

  for (const orderId of orderIdsToCancel) {
    try {
      await client.cancelOrder(execution.symbol, orderId);
      logger.info({ orderId, symbol: execution.symbol }, 'Cancelled Binance order during execution cancel');
    } catch (error) {
      logger.warn({
        orderId,
        symbol: execution.symbol,
        error: serializeError(error),
      }, 'Failed to cancel Binance order (may already be filled/cancelled)');
    }
  }

  if (execution.orderListId) {
    try {
      const { createBinanceClient } = await import('../../services/binance/binance-client');
      const binanceClient = createBinanceClient(wallet);
      await binanceClient.cancelOCO({ symbol: execution.symbol, orderListId: Number(execution.orderListId) });
      logger.info({ orderListId: execution.orderListId, symbol: execution.symbol }, 'Cancelled OCO order list');
    } catch (error) {
      logger.warn({
        orderListId: execution.orderListId,
        symbol: execution.symbol,
        error: serializeError(error),
      }, 'Failed to cancel OCO order list (may already be executed)');
    }
  }
};
