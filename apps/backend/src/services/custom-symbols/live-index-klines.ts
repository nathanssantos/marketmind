import { INTERVAL_MS, type KlineUpdatePayload, type TimeInterval } from '@marketmind/types';
import { logger } from '../../logging/logger';
import { persistKline, ReconnectionGuard } from '../klines/kline-stream-persistence';
import { getWebSocketService } from '../websocket';
import { KLINE_INTERVALS } from './custom-symbol-helpers';
import { INDEX_PRICE_DECIMALS } from './index-kline-backfill';

const EMIT_THROTTLE_MS = 250;

interface LiveKline {
  symbol: string;
  interval: TimeInterval;
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  lastEmitAt: number;
}

const formatPrice = (price: number): string => (Number.isFinite(price) ? price.toFixed(INDEX_PRICE_DECIMALS) : '0');

const updateOf = ({ symbol, interval, openTime, closeTime, open, high, low, close }: LiveKline): Omit<KlineUpdatePayload, 'isClosed'> => ({
  symbol,
  interval,
  marketType: 'SPOT',
  openTime,
  closeTime,
  open: formatPrice(open),
  high: formatPrice(high),
  low: formatPrice(low),
  close: formatPrice(close),
  volume: '0',
  quoteVolume: '0',
  trades: 0,
  takerBuyBaseVolume: '0',
  takerBuyQuoteVolume: '0',
  timestamp: Date.now(),
});

const emit = (kline: LiveKline, isClosed: boolean): void => {
  const webSocket = getWebSocketService();
  if (!webSocket) return;
  webSocket.emitKlineUpdate({ ...updateOf(kline), isClosed });
  kline.lastEmitAt = Date.now();
};

const reconnectionGuard = new ReconnectionGuard();

const persistClosed = async (kline: LiveKline): Promise<void> => {
  try {
    await persistKline({ ...updateOf(kline), isClosed: true }, reconnectionGuard, 'SPOT');
  } catch (error) {
    logger.warn({ symbol: kline.symbol, interval: kline.interval, error }, 'Failed to persist custom kline bucket');
  }
};

export class LiveIndexKlines {
  private readonly forming = new Map<string, LiveKline>();

  applyPrice(symbol: string, price: number, timestamp: number): void {
    for (const interval of KLINE_INTERVALS) this.applyPriceTo(interval, symbol, price, timestamp);
  }

  private applyPriceTo(interval: TimeInterval, symbol: string, price: number, timestamp: number): void {
    const intervalMs = INTERVAL_MS[interval];
    const openTime = Math.floor(timestamp / intervalMs) * intervalMs;
    const key = `${symbol}:${interval}`;
    const forming = this.forming.get(key);

    if (forming?.openTime === openTime) {
      forming.high = Math.max(forming.high, price);
      forming.low = Math.min(forming.low, price);
      forming.close = price;
      if (Date.now() - forming.lastEmitAt >= EMIT_THROTTLE_MS) emit(forming, false);
      return;
    }

    if (forming) {
      emit(forming, true);
      void persistClosed(forming);
    }
    const opened: LiveKline = {
      symbol, interval, openTime, closeTime: openTime + intervalMs - 1, open: price, high: price, low: price, close: price, lastEmitAt: 0,
    };
    this.forming.set(key, opened);
    emit(opened, false);
  }
}
