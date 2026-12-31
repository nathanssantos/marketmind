import type { AggTrade } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { BinanceWebSocketStreamBase } from './binance-ws-stream-base';
import { asStreamMessage, textIn } from './stream-message';
import { StreamObservers } from './stream-observers';

type AggTradeObserver = (trade: AggTrade) => void;

const TRADES_BEFORE_HALVING = 1000;
const TRADES_KEPT_IN_AVERAGE = 500;

export class BinanceAggTradeStreamService extends BinanceWebSocketStreamBase {
  protected readonly label = 'AggTrade';
  private subscribedSymbols = new Set<string>();
  private readonly observers = new StreamObservers<AggTrade>('AggTrade observer error');
  private rollingAvgVolume = new Map<string, { sum: number; count: number }>();

  protected override onStop(): void {
    this.subscribedSymbols.clear();
    this.rollingAvgVolume.clear();
  }

  protected onReconnected(): void {
    this.resubscribeAll();
  }

  subscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    if (!this.client || this.subscribedSymbols.has(s)) return;

    try {
      void this.client.subscribeAggregateTrades(s, 'usdm');
      this.subscribedSymbols.add(s);
      logger.trace({ symbol: s }, 'Subscribed to aggTrades');
    } catch (error) {
      logger.error({ error: serializeError(error), symbol: s }, 'Failed to subscribe aggTrades');
    }
  }

  unsubscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    this.subscribedSymbols.delete(s);
    this.rollingAvgVolume.delete(s);
  }

  onAggTradeUpdate(handler: AggTradeObserver): () => void {
    return this.observers.add(handler);
  }

  protected handleMessage(data: unknown): void {
    try {
      const msg = asStreamMessage(data);
      if (!msg || textIn(msg, 'eventType', 'e') !== 'aggTrade') return;

      const symbol = textIn(msg, 'symbol', 's');
      if (!symbol) return;

      const price = parseFloat(textIn(msg, 'price', 'p') ?? '0');
      const quantity = parseFloat(textIn(msg, 'quantity', 'q') ?? '0');
      if (price <= 0 || quantity <= 0) return;

      const trade: AggTrade = {
        tradeId: Number(msg['aggregateTradeId'] ?? msg['a'] ?? 0),
        symbol,
        price,
        quantity,
        quoteQuantity: price * quantity,
        isBuyerMaker: Boolean(msg['isBuyerMaker'] ?? msg['m']),
        timestamp: Number(msg['tradeTime'] ?? msg['T'] ?? Date.now()),
        marketType: 'FUTURES',
      };

      this.updateRollingAvg(symbol, quantity);
      const avg = this.getRollingAvg(symbol);
      const isLargeTrade = avg > 0 && quantity > avg * ORDER_FLOW_DEFAULTS.LARGE_TRADE_MULTIPLIER;

      const wsService = getWebSocketService();
      if (wsService) {
        wsService.emitAggTradeUpdate(symbol, trade, isLargeTrade);
      }

      this.observers.notify(trade);
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error handling aggTrade message');
    }
  }

  private updateRollingAvg(symbol: string, quantity: number): void {
    const s = symbol.toLowerCase();
    const existing = this.rollingAvgVolume.get(s) ?? { sum: 0, count: 0 };
    existing.sum += quantity;
    existing.count += 1;

    if (existing.count > TRADES_BEFORE_HALVING) {
      existing.sum = (existing.sum / existing.count) * TRADES_KEPT_IN_AVERAGE;
      existing.count = TRADES_KEPT_IN_AVERAGE;
    }
    this.rollingAvgVolume.set(s, existing);
  }

  private getRollingAvg(symbol: string): number {
    const entry = this.rollingAvgVolume.get(symbol.toLowerCase());
    if (!entry || entry.count === 0) return 0;
    return entry.sum / entry.count;
  }

  private resubscribeAll(): void {
    const symbols = Array.from(this.subscribedSymbols);
    this.subscribedSymbols.clear();
    for (const s of symbols) {
      this.subscribe(s);
    }
    logger.info({ count: symbols.length }, 'AggTrade resubscription complete');
  }

  getSubscribedSymbols(): string[] {
    return Array.from(this.subscribedSymbols);
  }
}

export const binanceAggTradeStreamService = new BinanceAggTradeStreamService();
