import { HELD_CANDLES_REPAIR_MIN_INTERVAL_MS } from '../../constants';
import { serializeError } from '../../utils/errors';
import { getKlineStreamService } from '../exchange-stream-factory';
import { prefetchKlines } from '../klines/kline-prefetch';
import { logger } from '../../logging/logger';
import { StoredCandleRepair } from '../klines/stored-candle-repair';
import { TRAILING_STOP_KLINES_READ, type TrailingKlineStream } from './trailing-stop-klines';

const keyOf = ({ exchange, marketType, symbol, interval }: TrailingKlineStream): string =>
  `${exchange}:${marketType}:${symbol}:${interval}`;

export class TrailingStopKlineHolds {
  private held = new Map<string, TrailingKlineStream>();
  private storedCandles = new StoredCandleRepair(HELD_CANDLES_REPAIR_MIN_INTERVAL_MS);

  async reconcile(read: TrailingKlineStream[]): Promise<void> {
    const readByKey = new Map(read.map((stream) => [keyOf(stream), stream]));

    for (const [key, stream] of Array.from(this.held)) {
      if (readByKey.has(key)) continue;
      await this.release(key, stream);
    }

    for (const [key, stream] of readByKey) {
      if (this.held.has(key) && !(await this.wasLost(key, stream))) continue;
      await this.hold(key, stream);
    }
  }

  private async wasLost(key: string, stream: TrailingKlineStream): Promise<boolean> {
    try {
      const streamService = await getKlineStreamService(stream.exchange, stream.marketType);
      if (streamService.hasSubscription(stream.symbol, stream.interval)) return false;
    } catch (error) {
      logger.error({ ...stream, error: serializeError(error) }, 'Could not check the kline stream a trailing stop reads');
      return false;
    }
    this.held.delete(key);
    logger.warn({ ...stream }, 'The kline stream a trailing stop reads was released by someone else, holding it again');
    return true;
  }

  private async hold(key: string, stream: TrailingKlineStream): Promise<void> {
    try {
      const streamService = await getKlineStreamService(stream.exchange, stream.marketType);
      await streamService.subscribe(stream.symbol, stream.interval);
      this.held.set(key, stream);
      if (stream.exchange !== 'BINANCE') return;
      await prefetchKlines({
        symbol: stream.symbol,
        interval: stream.interval,
        marketType: stream.marketType,
        targetCount: TRAILING_STOP_KLINES_READ,
        silent: true,
      });
      this.storedCandles.startInBackground(stream);
    } catch (error) {
      logger.error({ ...stream, error: serializeError(error) }, 'Could not hold the kline stream a trailing stop reads');
    }
  }

  private async release(key: string, stream: TrailingKlineStream): Promise<void> {
    this.held.delete(key);
    try {
      const streamService = await getKlineStreamService(stream.exchange, stream.marketType);
      streamService.unsubscribe(stream.symbol, stream.interval);
    } catch (error) {
      logger.error({ ...stream, error: serializeError(error) }, 'Could not release the kline stream a trailing stop read');
    }
  }
}

export const trailingStopKlineHolds = new TrailingStopKlineHolds();
