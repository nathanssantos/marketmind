import type { FuturesPosition } from '@marketmind/types';
import { getFuturesClient, getSpotClient } from '../../../exchange';
import { logger } from '../../../logging/logger';
import { createBinanceFuturesClient } from '../../../services/binance/binance-futures-client';
import { closeInFull } from '../../../services/trading/close-in-full';
import type { FilledExitOrder } from '../../../services/trading/exit-order-record';
import { filledPriceOf } from '../../../services/trading/filled-price';
import { readStepSizeToClose } from '../../../services/trading/position-to-close';
import { serializeError } from '../../../utils/errors';
import { formatQuantityForBinance } from '../../../utils/formatters';
import { badRequest, internalServerError } from '../../../utils/trpc-errors';
import type { ClosedExecution } from './close-summaries';
import { describeCloseInParts, describeGoneClose } from './describe-close';
import { closeTradesWhenTheCloseWasRefused } from './gone-position';
import { cancelProtectionOfClosedTrades, cancelProtectionOfEachTrade } from './protection-of-closed-trades';
import type { TradesToClose } from './trades-to-close';

export interface AskedExit {
  position: FuturesPosition | null;
  exitPrice: number;
}

export interface SentExit {
  exitPrice: number;
  order: FilledExitOrder | null;
  protectionCancellation: Promise<void>;
}

type ExitAnswer = { sent: SentExit } | { closed: ClosedExecution };

const sideToSend = ({ execution }: TradesToClose): 'BUY' | 'SELL' => (execution.side === 'LONG' ? 'SELL' : 'BUY');

const priceOr = (filledPrice: number, askedPrice: number): number => (filledPrice > 0 ? filledPrice : askedPrice);

export const quantityToClose = ({ storedQuantity }: TradesToClose, position: FuturesPosition | null): number =>
  position ? Math.abs(parseFloat(position.positionAmt)) : storedQuantity;

const sendFuturesExit = async (close: TradesToClose, { position, exitPrice }: AskedExit): Promise<ExitAnswer> => {
  const { wallet, execution: { symbol }, trades, marketType, closesTheExchangeSize } = close;
  const client = getFuturesClient(wallet);
  const stepSize = await readStepSizeToClose(symbol);

  const submit = (order: { quantity: string; newClientOrderId?: string }): ReturnType<typeof client.submitOrder> => client.submitOrder({
    symbol,
    side: sideToSend(close),
    type: 'MARKET',
    reduceOnly: true,
    newOrderRespType: 'RESULT',
    ...order,
  });
  const result = position
    ? await closeInFull({
        wallet,
        getClient: () => createBinanceFuturesClient(wallet),
        symbol,
        position,
        stepSize,
        readPosition: () => client.getPosition(symbol),
        submit,
      })
    : null;
  if (result?.closedInParts) return { closed: await describeCloseInParts(close, result, result.closedInParts) };

  const order = result?.orders[0] ?? await submit({ quantity: formatQuantityForBinance(quantityToClose(close, position), stepSize) });
  const protectionCancellation = closesTheExchangeSize
    ? cancelProtectionOfClosedTrades(wallet, trades)
    : cancelProtectionOfEachTrade(wallet, trades, marketType);
  return { sent: { order, exitPrice: priceOr(filledPriceOf(order), exitPrice), protectionCancellation } };
};

const sendSpotExit = async (close: TradesToClose, { exitPrice }: AskedExit): Promise<ExitAnswer> => {
  const { wallet, execution: { symbol }, trades, storedQuantity, marketType } = close;
  await cancelProtectionOfEachTrade(wallet, trades, marketType);
  const order = await getSpotClient(wallet).submitOrder({ symbol, side: sideToSend(close), type: 'MARKET', quantity: storedQuantity });
  return { sent: { order, exitPrice: priceOr(order.price ? parseFloat(order.price) : 0, exitPrice), protectionCancellation: Promise.resolve() } };
};

export const sendLiveExit = async (close: TradesToClose, asked: AskedExit): Promise<ExitAnswer> => {
  const { wallet, execution, trades, storedQuantity, leverage, marketType, closesTheExchangeSize } = close;
  try {
    const answer = marketType === 'FUTURES' ? await sendFuturesExit(close, asked) : await sendSpotExit(close, asked);
    if ('sent' in answer) {
      logger.info({
        executionId: execution.id,
        orderId: answer.sent.order?.orderId,
        symbol: execution.symbol,
        side: sideToSend(close),
        quantity: quantityToClose(close, asked.position),
        storedQuantity,
        executionCount: trades.length,
        exitPrice: answer.sent.exitPrice,
        marketType: execution.marketType,
        leverage,
      }, 'Manual close: Binance exit order executed for all sibling executions');
    }
    return answer;
  } catch (error) {
    logger.error({ executionId: execution.id, error: serializeError(error) }, 'Failed to execute Binance exit order');

    const gone = closesTheExchangeSize ? await closeTradesWhenTheCloseWasRefused(wallet, execution, error) : null;
    if (gone) return { closed: await describeGoneClose(close, gone) };

    throw internalServerError(error instanceof Error ? error.message : 'Failed to execute exit order on Binance', error);
  }
};

export const simulatePaperExit = ({ wallet, execution, trades, leverage }: TradesToClose, exitPrice: string | undefined): SentExit => {
  if (!exitPrice) throw badRequest('Exit price is required for paper trading');
  logger.info({
    executionId: execution.id,
    walletType: wallet.walletType,
    marketType: execution.marketType,
    leverage,
    executionCount: trades.length,
  }, 'Manual close: Paper mode - simulating exit');
  return { order: null, exitPrice: parseFloat(exitPrice), protectionCancellation: Promise.resolve() };
};
