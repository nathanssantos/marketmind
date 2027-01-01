import type { Wallet } from '../../db/schema';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { createBinanceClient } from '../binance/binance-client';
import { withinReadLimit } from '../binance/bounded-exchange-call';

export const readSpotPrice = async (wallet: Wallet, symbol: string): Promise<number> => {
  const ticker = await withinReadLimit(guardBinanceCall(() => createBinanceClient(wallet).getSymbolPriceTicker({ symbol })));
  const [first] = Array.isArray(ticker) ? ticker : [ticker];
  return Number(first?.price);
};
