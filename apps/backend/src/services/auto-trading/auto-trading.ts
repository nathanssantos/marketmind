import type { MarketType, PositionSide } from '@marketmind/types';
import type { Wallet } from '../../db/schema';
import {
  executeBinanceOrder as executeBinanceOrderImpl,
  closePosition as closePositionImpl,
  setFuturesLeverage as setFuturesLeverageImpl,
  setFuturesMarginType as setFuturesMarginTypeImpl,
  type AcceptedBinanceOrder,
} from '../binance/binance-order-executor';
import { createStopLossOrder as createSLOrder, createTakeProfitOrder as createTPOrder, type CreatedProtectionOrder } from '../protection/protection-orders';

const LIMIT_BEYOND_STOP = { SELL: 0.99, BUY: 1.01 } as const;

interface AlgoOrderResult {
  algoId: string;
  isAlgoOrder: true;
}

interface RegularOrderResult {
  orderId: string;
  isAlgoOrder: false;
}

export type OrderResult = AlgoOrderResult | RegularOrderResult;

export interface OrderParams {
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'MARKET' | 'STOP_LOSS_LIMIT' | 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
  quantity: number;
  price?: number;
  stopPrice?: number;
  timeInForce?: 'GTC' | 'IOC' | 'FOK';
  reduceOnly?: boolean;
  clientOrderId?: string;
}

const toOrderResult = (created: CreatedProtectionOrder): OrderResult =>
  created.algoId === undefined
    ? { orderId: created.orderId, isAlgoOrder: false }
    : { algoId: created.algoId, isAlgoOrder: true };

interface StopLossToPlace {
  wallet: Wallet;
  symbol: string;
  quantity: number;
  stopLoss: number;
  side: PositionSide;
  marketType?: MarketType;
}

interface TakeProfitToPlace {
  wallet: Wallet;
  symbol: string;
  quantity: number;
  takeProfit: number;
  side: PositionSide;
  marketType?: MarketType;
}

export class AutoTradingService {
  async executeBinanceOrder(
    wallet: Wallet,
    orderParams: OrderParams,
    marketType: MarketType = 'FUTURES'
  ): Promise<AcceptedBinanceOrder> {
    return executeBinanceOrderImpl(wallet, orderParams, marketType);
  }

  async createStopLossOrder({ wallet, symbol, quantity, stopLoss, side, marketType = 'FUTURES' }: StopLossToPlace): Promise<OrderResult> {
    if (marketType === 'FUTURES') {
      const result = await createSLOrder({ wallet, symbol, side, quantity, triggerPrice: stopLoss, marketType });
      return toOrderResult(result);
    }

    const orderSide = side === 'LONG' ? 'SELL' : 'BUY';
    const orderParams: OrderParams = {
      symbol,
      side: orderSide,
      type: 'STOP_LOSS_LIMIT',
      quantity,
      stopPrice: stopLoss,
      price: stopLoss * LIMIT_BEYOND_STOP[orderSide],
      timeInForce: 'GTC',
    };

    const result = await this.executeBinanceOrder(wallet, orderParams, 'SPOT');
    return { orderId: result.orderId, isAlgoOrder: false };
  }

  async createTakeProfitOrder({ wallet, symbol, quantity, takeProfit, side, marketType = 'FUTURES' }: TakeProfitToPlace): Promise<OrderResult> {
    if (marketType === 'FUTURES') {
      const result = await createTPOrder({ wallet, symbol, side, quantity, triggerPrice: takeProfit, marketType });
      return toOrderResult(result);
    }

    const orderSide = side === 'LONG' ? 'SELL' : 'BUY';
    const orderParams: OrderParams = {
      symbol,
      side: orderSide,
      type: 'LIMIT',
      quantity,
      price: takeProfit,
      timeInForce: 'GTC',
    };

    const result = await this.executeBinanceOrder(wallet, orderParams, 'SPOT');
    return { orderId: result.orderId, isAlgoOrder: false };
  }

  async closePosition(
    wallet: Wallet,
    symbol: string,
    quantity: number,
    side: 'BUY' | 'SELL',
    marketType: MarketType
  ): Promise<{ orderId: string; avgPrice: number } | null> {
    return closePositionImpl(wallet, symbol, quantity, side, marketType);
  }

  async setFuturesLeverage(wallet: Wallet, symbol: string, leverage: number): Promise<void> {
    return setFuturesLeverageImpl(wallet, symbol, leverage);
  }

  async setFuturesMarginType(wallet: Wallet, symbol: string, marginType: 'ISOLATED' | 'CROSSED'): Promise<void> {
    return setFuturesMarginTypeImpl(wallet, symbol, marginType);
  }
}

export const autoTradingService = new AutoTradingService();
