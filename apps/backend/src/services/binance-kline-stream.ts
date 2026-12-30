import type { MarketType } from '@marketmind/types';
import { getWsKeyForProductGroup, type KlineInterval } from 'binance';
import { ReconnectionGuard } from './kline-stream-persistence';
import { BinanceKlineStreamBase, klineTopicOf, type KlineStreamTarget } from './binance-kline-stream-base';

export type { KlineUpdate } from './binance-kline-stream-base';

const KLINE_STREAM_NAME = 'kline';

const spotReconnectionGuard = new ReconnectionGuard();
const futuresReconnectionGuard = new ReconnectionGuard();

export class BinanceKlineStreamService extends BinanceKlineStreamBase {
  protected readonly marketType: MarketType = 'SPOT';
  protected readonly reconnectionGuard = spotReconnectionGuard;
  protected readonly logLabel = 'kline';

  protected subscribeOnClient(symbol: string, interval: string): void {
    void this.client!.subscribeSpotKline(symbol, interval as KlineInterval);
  }

  protected unsubscribeOnClient(streams: KlineStreamTarget[]): void {
    void this.client!.unsubscribe(streams.map(klineTopicOf), getWsKeyForProductGroup('spot', KLINE_STREAM_NAME));
  }
}

export const binanceKlineStreamService = new BinanceKlineStreamService();

export class BinanceFuturesKlineStreamService extends BinanceKlineStreamBase {
  protected readonly marketType: MarketType = 'FUTURES';
  protected readonly reconnectionGuard = futuresReconnectionGuard;
  protected readonly logLabel = 'futures kline';
  // FUTURES subscribers (auto-trading, scalping) may subscribe before the
  // service is explicitly started; mirror the original lazy-start behavior.
  protected override readonly autoStartOnSubscribe = true;

  protected subscribeOnClient(symbol: string, interval: string): void {
    void this.client!.subscribeKlines(symbol, interval as KlineInterval, 'usdm');
  }

  protected unsubscribeOnClient(streams: KlineStreamTarget[]): void {
    void this.client!.unsubscribe(streams.map(klineTopicOf), getWsKeyForProductGroup('usdm', KLINE_STREAM_NAME));
  }
}

export const binanceFuturesKlineStreamService = new BinanceFuturesKlineStreamService();
