import type { FuturesOrder } from '@marketmind/types';
import type { DatabaseType } from '../../db/client';
import { tradeExecutions, type NewTradeExecution, type Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { autoTradingService } from '../../services/auto-trading/auto-trading';
import { createBinanceFuturesClient, getOrderFill } from '../../services/binance/binance-futures-client';
import { toPositionSide } from '../../services/trading/paper-fill';
import { sumCommissionsAsPaid } from '../../services/wallets/commission-in-quote-asset';
import { generateEntityId } from '../../utils/id';
import type { FuturesOrderToPlace } from './futures-order-input';

interface MarketOrder {
  db: DatabaseType;
  userId: string;
  wallet: Wallet;
  order: FuturesOrderToPlace;
  placed: Pick<FuturesOrder, 'orderId'> & { avgPrice?: string };
  leverage: number;
}

interface MarketFill {
  price: number;
  entryFee?: ReturnType<typeof sumCommissionsAsPaid>;
}

type PlacedLeg = Awaited<ReturnType<typeof autoTradingService.createStopLossOrder>>;

const placeStopLoss = async ({ wallet, order: { symbol, side, quantity, stopLoss } }: MarketOrder): Promise<PlacedLeg | null> => {
  if (!stopLoss) return null;
  try {
    return await autoTradingService.createStopLossOrder({
      wallet,
      symbol,
      quantity: parseFloat(quantity),
      stopLoss: parseFloat(stopLoss),
      side: toPositionSide(side),
      marketType: 'FUTURES',
    });
  } catch (error) {
    logger.error({ error: serializeError(error), symbol }, '[createOrder] Failed to place MARKET SL order');
    return null;
  }
};

const placeTakeProfit = async ({ wallet, order: { symbol, side, quantity, takeProfit } }: MarketOrder): Promise<PlacedLeg | null> => {
  if (!takeProfit) return null;
  try {
    return await autoTradingService.createTakeProfitOrder({
      wallet,
      symbol,
      quantity: parseFloat(quantity),
      takeProfit: parseFloat(takeProfit),
      side: toPositionSide(side),
      marketType: 'FUTURES',
    });
  } catch (error) {
    logger.error({ error: serializeError(error), symbol }, '[createOrder] Failed to place MARKET TP order');
    return null;
  }
};

const readFill = async ({ wallet, order: { symbol }, placed: { orderId, avgPrice } }: MarketOrder): Promise<MarketFill> => {
  const answeredPrice = parseFloat(avgPrice ?? '0');
  if (answeredPrice > 0 || Number.isNaN(answeredPrice)) return { price: answeredPrice };

  try {
    const orderFill = await getOrderFill(createBinanceFuturesClient(wallet), symbol, orderId);
    if (!orderFill || orderFill.avgPrice <= 0) return { price: answeredPrice };

    const entryFee = sumCommissionsAsPaid(symbol, orderFill.commissions);
    logger.info(
      { symbol, orderId, fillPrice: orderFill.avgPrice, entryFee },
      '[createOrder] Recovered MARKET fill price from its fills (avgPrice was missing from submit response)',
    );
    return { price: orderFill.avgPrice, entryFee };
  } catch (error) {
    logger.warn(
      { error: serializeError(error), symbol, orderId },
      '[createOrder] Could not recover MARKET fill price — using input.price as placeholder; next ORDER_TRADE_UPDATE will correct it',
    );
    return { price: answeredPrice };
  }
};

const algoIdOf = (leg: PlacedLeg | null): string | null => (leg?.isAlgoOrder === true ? leg.algoId : null);

const orderIdOf = (leg: PlacedLeg | null): string | null => (leg?.isAlgoOrder === false ? leg.orderId : null);

const feeColumnsOf = ({ entryFee }: MarketFill): Pick<NewTradeExecution, 'entryFee' | 'commissionAsset'> =>
  entryFee && entryFee.amount > 0 ? { entryFee: entryFee.amount.toString(), commissionAsset: entryFee.asset } : {};

export const protectMarketOrder = async (market: MarketOrder): Promise<void> => {
  const { db, userId, order, placed: { orderId }, leverage } = market;
  const { walletId, symbol, quantity, stopLoss, takeProfit } = order;
  const stopLossLeg = await placeStopLoss(market);
  const takeProfitLeg = await placeTakeProfit(market);
  if (!stopLossLeg && !takeProfitLeg) return;

  const fill = await readFill(market);
  await db.insert(tradeExecutions).values({
    id: generateEntityId(),
    userId,
    walletId,
    symbol,
    side: toPositionSide(order.side),
    entryOrderId: orderId,
    entryPrice: fill.price > 0 ? fill.price.toString() : (order.price ?? '0'),
    ...feeColumnsOf(fill),
    quantity,
    stopLoss,
    takeProfit,
    stopLossAlgoId: algoIdOf(stopLossLeg),
    takeProfitAlgoId: algoIdOf(takeProfitLeg),
    stopLossOrderId: orderIdOf(stopLossLeg),
    takeProfitOrderId: orderIdOf(takeProfitLeg),
    stopLossIsAlgo: stopLossLeg?.isAlgoOrder ?? false,
    takeProfitIsAlgo: takeProfitLeg?.isAlgoOrder ?? false,
    status: 'open',
    openedAt: new Date(),
    entryOrderType: 'MARKET',
    marketType: 'FUTURES',
    leverage,
  });
  logger.info({ symbol, orderId, fillPrice: fill.price }, '[createOrder] Created tradeExecution for manual MARKET order with SL/TP');
};
