import type { ExchangeId, MarketType } from '@marketmind/types';
import type { KlineCloseHandler } from './binance/binance-kline-stream-base';

export interface KlineStreamSubscriber {
  subscribe(symbol: string, interval: string): void | Promise<void>;
  unsubscribe(symbol: string, interval: string): void;
  hasSubscription(symbol: string, interval: string): boolean;
  onKlineClose?(handler: KlineCloseHandler): () => void;
}

export const getKlineStreamService = async (exchange: ExchangeId, marketType: MarketType): Promise<KlineStreamSubscriber> => {
  if (exchange === 'INTERACTIVE_BROKERS') {
    const { ibKlineStreamService } = await import('./klines/ib-kline-stream-service');
    return ibKlineStreamService;
  }

  const { binanceKlineStreamService, binanceFuturesKlineStreamService } = await import('./binance/binance-kline-stream');
  return marketType === 'FUTURES' ? binanceFuturesKlineStreamService : binanceKlineStreamService;
};
