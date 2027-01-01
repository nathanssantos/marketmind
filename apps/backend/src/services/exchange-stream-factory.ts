import type { MarketType } from '@marketmind/types';
import type { KlineCloseHandler } from './binance/binance-kline-stream-base';

export interface KlineStreamSubscriber {
  subscribe(symbol: string, interval: string): void | Promise<void>;
  unsubscribe(symbol: string, interval: string): void;
  hasSubscription(symbol: string, interval: string): boolean;
  onKlineClose?(handler: KlineCloseHandler): () => void;
}

export const getKlineStreamService = async (marketType: MarketType): Promise<KlineStreamSubscriber> => {
  const { binanceKlineStreamService, binanceFuturesKlineStreamService } = await import('./binance/binance-kline-stream');
  return marketType === 'FUTURES' ? binanceFuturesKlineStreamService : binanceKlineStreamService;
};
