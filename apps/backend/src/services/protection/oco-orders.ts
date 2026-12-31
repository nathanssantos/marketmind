import type { PositionSide } from '@marketmind/types';
import { serializeError } from '../../utils/errors';
import type { Wallet } from '../../db/schema';
import { createBinanceClient, isPaperWallet } from '../binance/binance-client';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { logger } from '../../logging/logger';

interface OCOOrderParams {
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  stopPrice: number;
  stopLimitPrice: number;
}

interface OCOOrderResult {
  orderListId: number;
  contingencyType: string;
  listStatusType: string;
  listOrderStatus: string;
  orders?: {
    orderId: number;
    symbol: string;
  }[];
  orderReports: {
    orderId: number;
    clientOrderId: string;
    type: string;
    side: string;
    status: string;
    price: string;
    stopPrice?: string;
  }[];
}

export interface ExitOCOResult {
  orderListId: string;
  stopLossOrderId: string;
  takeProfitOrderId: string;
}

const submitOCO = async (wallet: Wallet, { symbol, side, quantity, price, stopPrice, stopLimitPrice }: OCOOrderParams): Promise<OCOOrderResult> => {
  const client = createBinanceClient(wallet);
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- the replacement names the legs in another way, and only the robot on a testnet spot wallet sends this pair
  return guardBinanceCall<OCOOrderResult>(() => client.submitNewOCO({
    symbol,
    side,
    quantity,
    price,
    stopPrice,
    stopLimitPrice,
    stopLimitTimeInForce: 'GTC',
  }));
};

const STOP_LIMIT_BELOW = 0.995;
const STOP_LIMIT_ABOVE = 1.005;

interface ExitOcoToPlace {
  wallet: Wallet;
  symbol: string;
  quantity: number;
  stopLoss: number;
  takeProfit: number;
  side: PositionSide;
}

export class OCOOrderService {
  async createExitOCO({ wallet, symbol, quantity, stopLoss, takeProfit, side }: ExitOcoToPlace): Promise<ExitOCOResult | null> {
    if (isPaperWallet(wallet)) {
      logger.warn({ symbol }, 'Paper wallet cannot place real OCO orders');
      return null;
    }

    if (wallet.marketType === 'FUTURES') {
      logger.warn({ symbol, marketType: wallet.marketType }, 'OCO orders not supported on FUTURES - use separate SL/TP orders');
      return null;
    }

    const orderSide = side === 'LONG' ? 'SELL' : 'BUY';
    const slLimitPrice = stopLoss * (orderSide === 'SELL' ? STOP_LIMIT_BELOW : STOP_LIMIT_ABOVE);

    try {
      const ocoResult = await submitOCO(wallet, {
        symbol,
        side: orderSide,
        quantity,
        price: takeProfit,
        stopPrice: stopLoss,
        stopLimitPrice: slLimitPrice,
      });

      const stopLossOrder = ocoResult.orderReports.find(o => o.type === 'STOP_LOSS_LIMIT');
      const takeProfitOrder = ocoResult.orderReports.find(o => o.type === 'LIMIT_MAKER' || o.type === 'LIMIT');

      logger.info({
        symbol,
        side,
        orderListId: ocoResult.orderListId,
        stopLossOrderId: stopLossOrder?.orderId,
        takeProfitOrderId: takeProfitOrder?.orderId,
        stopLoss,
        takeProfit,
        quantity,
      }, '[OCO] Exit orders placed successfully');

      return {
        orderListId: String(ocoResult.orderListId),
        stopLossOrderId: stopLossOrder?.orderId ? String(stopLossOrder.orderId) : '0',
        takeProfitOrderId: takeProfitOrder?.orderId ? String(takeProfitOrder.orderId) : '0',
      };
    } catch (error) {
      logger.error({
        error: serializeError(error),
        symbol,
        side,
        stopLoss,
        takeProfit,
        quantity,
      }, '[OCO] Failed to place exit orders');
      return null;
    }
  }
}

export const ocoOrderService = new OCOOrderService();
