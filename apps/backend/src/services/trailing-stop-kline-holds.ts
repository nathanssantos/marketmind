import { serializeError } from '../utils/errors';
import { getKlineStreamService } from './exchange-stream-factory';
import { prefetchKlines } from './kline-prefetch';
import { logger } from './logger';
import { TRAILING_STOP_KLINES_READ, type TrailingKlineStream } from './trailing-stop-klines';

const keyOf = ({ exchange, marketType, symbol, interval }: TrailingKlineStream): string =>
  `${exchange}:${marketType}:${symbol}:${interval}`;

export class TrailingStopKlineHolds {
  private held = new Map<string, TrailingKlineStream>();

  async reconcile(read: TrailingKlineStream[]): Promise<void> {
    const readByKey = new Map(read.map((stream) => [keyOf(stream), stream]));

    for (const [key, stream] of Array.from(this.held)) {
      if (readByKey.has(key)) continue;
      await this.release(key, stream);
    }

    for (const [key, stream] of readByKey) {
      if (this.held.has(key)) continue;
      await this.hold(key, stream);
    }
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
