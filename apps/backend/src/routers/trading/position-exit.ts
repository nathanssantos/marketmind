import type { Position, Wallet } from '../../db/schema';
import { getFuturesClient, getSpotClient } from '../../exchange';
import { logger } from '../../logging/logger';
import { filledPriceOf } from '../../services/trading/filled-price';
import { serializeError } from '../../utils/errors';
import { badRequest, internalServerError } from '../../utils/trpc-errors';

interface PositionToExit {
  wallet: Wallet;
  position: Position;
}

interface PositionExit {
  exitPrice: number;
  exitOrderId: string | null;
}

interface SentOrder {
  orderId: string;
  filledPrice: number;
}

const submitExitOrder = async ({ wallet, position }: PositionToExit, side: 'BUY' | 'SELL'): Promise<SentOrder> => {
  const { symbol, marketType } = position;
  const quantity = parseFloat(position.entryQty);
  if (marketType === 'FUTURES') {
    const order = await getFuturesClient(wallet).submitOrder({
      symbol,
      side,
      type: 'MARKET',
      quantity: String(quantity),
      reduceOnly: true,
      newOrderRespType: 'RESULT',
    });
    return { orderId: order.orderId, filledPrice: filledPriceOf(order) };
  }

  const order = await getSpotClient(wallet).submitOrder({ symbol, side, type: 'MARKET', quantity });
  return { orderId: order.orderId, filledPrice: order.price ? parseFloat(order.price) : 0 };
};

export const sendExitOrder = async (exit: PositionToExit, askedPrice: string | undefined): Promise<PositionExit> => {
  const { position } = exit;
  const { id: positionId, symbol, marketType } = position;
  const side = position.side === 'LONG' ? 'SELL' : 'BUY';
  try {
    const { orderId, filledPrice } = await submitExitOrder(exit, side);
    const priceAsked = askedPrice ? parseFloat(askedPrice) : 0;
    const exitPrice = filledPrice > 0 ? filledPrice : priceAsked;
    logger.info({
      positionId,
      orderId,
      symbol,
      side,
      quantity: parseFloat(position.entryQty),
      exitPrice,
      exitSource: 'MANUAL',
      marketType,
      leverage: position.leverage ?? 1,
      message: 'Position closed manually by user',
    }, '> [MANUAL] Manual close position: Binance exit order executed');
    return { exitPrice, exitOrderId: orderId };
  } catch (error) {
    logger.error({ positionId, error: serializeError(error) }, 'Failed to execute Binance exit order for position');
    throw internalServerError(error instanceof Error ? error.message : 'Failed to execute exit order on Binance', error);
  }
};

export const simulateExit = ({ wallet, position }: PositionToExit, askedPrice: string | undefined): PositionExit => {
  if (!askedPrice) throw badRequest('Exit price is required for paper trading');
  logger.info({
    positionId: position.id,
    walletType: wallet.walletType,
    exitSource: 'MANUAL',
    marketType: position.marketType,
    leverage: position.leverage ?? 1,
    message: 'Position closed manually by user (paper trading)',
  }, '> [MANUAL] Manual close position: Paper mode - simulating exit');
  return { exitPrice: parseFloat(askedPrice), exitOrderId: null };
};
