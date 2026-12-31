import type { MarkPriceUpdate } from '@marketmind/types';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { BinanceWebSocketStreamBase } from './binance-ws-stream-base';
import { asStreamMessage, textIn } from './stream-message';
import { StreamObservers } from './stream-observers';

type MarkPriceObserver = (update: MarkPriceUpdate) => void;

interface CachedMarkPrice extends MarkPriceUpdate {
  receivedAt: number;
}

export class BinanceMarkPriceStreamService extends BinanceWebSocketStreamBase {
  protected readonly label = 'MarkPrice';
  private subscribedSymbols = new Set<string>();
  private readonly observers = new StreamObservers<MarkPriceUpdate>('MarkPrice observer error');
  private cache = new Map<string, CachedMarkPrice>();

  protected override onStop(): void {
    this.subscribedSymbols.clear();
    this.cache.clear();
  }

  protected onReconnected(): void {
    this.resubscribeAll();
  }

  subscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    if (!this.client || this.subscribedSymbols.has(s)) return;

    try {
      void this.client.subscribeMarkPrice(s, 'usdm', 1000);
      this.subscribedSymbols.add(s);
      logger.trace({ symbol: s }, 'Subscribed to markPrice');
    } catch (error) {
      logger.error({ error: serializeError(error), symbol: s }, 'Failed to subscribe markPrice');
    }
  }

  unsubscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    this.subscribedSymbols.delete(s);
    this.cache.delete(s.toUpperCase());
  }

  onMarkPriceUpdate(handler: MarkPriceObserver): () => void {
    return this.observers.add(handler);
  }

  getCached(symbol: string, maxAgeMs = 10_000): MarkPriceUpdate | null {
    const cached = this.cache.get(symbol.toUpperCase());
    if (!cached) return null;
    if (Date.now() - cached.receivedAt > maxAgeMs) return null;
    return cached;
  }

  protected handleMessage(data: unknown): void {
    try {
      const msg = asStreamMessage(data);
      if (!msg || textIn(msg, 'eventType', 'e') !== 'markPriceUpdate') return;

      const symbol = textIn(msg, 'symbol', 's')?.toUpperCase();
      if (!symbol) return;

      const markPrice = parseFloat(textIn(msg, 'markPrice', 'p') ?? '0');
      const indexPrice = parseFloat(textIn(msg, 'indexPrice', 'i') ?? '0');
      const estimatedSettlePrice = parseFloat(textIn(msg, 'estimatedSettlePrice', 'P') ?? '0');
      const fundingRate = parseFloat(textIn(msg, 'fundingRate', 'r') ?? '0');
      const nextFundingTime = parseInt(textIn(msg, 'nextFundingTime', 'T') ?? '0', 10);
      const eventTime = parseInt(textIn(msg, 'eventTime', 'E') ?? String(Date.now()), 10);

      if (markPrice <= 0) return;

      const update: MarkPriceUpdate = {
        symbol,
        markPrice,
        indexPrice,
        estimatedSettlePrice,
        fundingRate,
        nextFundingTime,
        timestamp: eventTime,
      };

      this.cache.set(symbol, { ...update, receivedAt: Date.now() });

      const wsService = getWebSocketService();
      if (wsService) {
        wsService.emitMarkPriceUpdate(symbol, update);
      }

      this.observers.notify(update);
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error handling markPrice message');
    }
  }

  private resubscribeAll(): void {
    const symbols = Array.from(this.subscribedSymbols);
    this.subscribedSymbols.clear();
    for (const s of symbols) {
      this.subscribe(s);
    }
    logger.info({ count: symbols.length }, 'MarkPrice resubscription complete');
  }

  getSubscribedSymbols(): string[] {
    return Array.from(this.subscribedSymbols);
  }
}

export const binanceMarkPriceStreamService = new BinanceMarkPriceStreamService();
