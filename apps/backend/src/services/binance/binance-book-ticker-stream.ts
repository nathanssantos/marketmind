import type { BookTickerUpdate } from '@marketmind/types';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { BinanceWebSocketStreamBase } from './binance-ws-stream-base';
import { asStreamMessage, textIn } from './stream-message';
import { StreamObservers } from './stream-observers';

type BookTickerObserver = (update: BookTickerUpdate) => void;

export class BinanceBookTickerStreamService extends BinanceWebSocketStreamBase {
  protected readonly label = 'BookTicker';
  private subscribedSymbols = new Set<string>();
  private readonly observers = new StreamObservers<BookTickerUpdate>('BookTicker observer error');

  protected override onStop(): void {
    this.subscribedSymbols.clear();
  }

  protected onReconnected(): void {
    this.resubscribeAll();
  }

  subscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    if (!this.client || this.subscribedSymbols.has(s)) return;

    try {
      void this.client.subscribeSymbolBookTicker(s, 'usdm');
      this.subscribedSymbols.add(s);
      logger.trace({ symbol: s }, 'Subscribed to bookTicker');
    } catch (error) {
      logger.error({ error: serializeError(error), symbol: s }, 'Failed to subscribe bookTicker');
    }
  }

  unsubscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    this.subscribedSymbols.delete(s);
  }

  onBookTickerUpdate(handler: BookTickerObserver): () => void {
    return this.observers.add(handler);
  }

  protected handleMessage(data: unknown): void {
    try {
      const msg = asStreamMessage(data);
      if (!msg || textIn(msg, 'eventType', 'e') !== 'bookTicker') return;

      const symbol = textIn(msg, 'symbol', 's');
      if (!symbol) return;

      const bidPrice = parseFloat(textIn(msg, 'bestBidPrice', 'b') ?? '0');
      const bidQty = parseFloat(textIn(msg, 'bestBidQuantity', 'B') ?? '0');
      const askPrice = parseFloat(textIn(msg, 'bestAskPrice', 'a') ?? '0');
      const askQty = parseFloat(textIn(msg, 'bestAskQuantity', 'A') ?? '0');

      if (bidPrice <= 0 || askPrice <= 0) return;

      const microprice = (bidPrice * askQty + askPrice * bidQty) / (bidQty + askQty);
      const spread = askPrice - bidPrice;
      const spreadPercent = (spread / askPrice) * 100;

      const update: BookTickerUpdate = {
        symbol,
        bidPrice,
        bidQty,
        askPrice,
        askQty,
        microprice,
        spread,
        spreadPercent,
        timestamp: Date.now(),
      };

      const wsService = getWebSocketService();
      if (wsService) {
        wsService.emitBookTickerUpdate(symbol, update);
      }

      this.observers.notify(update);
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error handling bookTicker message');
    }
  }

  private resubscribeAll(): void {
    const symbols = Array.from(this.subscribedSymbols);
    this.subscribedSymbols.clear();
    for (const s of symbols) {
      this.subscribe(s);
    }
    logger.info({ count: symbols.length }, 'BookTicker resubscription complete');
  }

  getSubscribedSymbols(): string[] {
    return Array.from(this.subscribedSymbols);
  }
}

export const binanceBookTickerStreamService = new BinanceBookTickerStreamService();
