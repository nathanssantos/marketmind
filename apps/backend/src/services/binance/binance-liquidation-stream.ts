import type { LiquidityHeatmapLiquidation } from '@marketmind/types';
import type { WebsocketClient } from 'binance';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { BinanceWebSocketStreamBase } from './binance-ws-stream-base';
import { StreamObservers } from './stream-observers';
import { asStreamMessage, textIn } from './stream-message';

type LiquidationObserver = (event: LiquidityHeatmapLiquidation) => void;

const MAX_HISTORY = 500;

export class BinanceLiquidationStreamService extends BinanceWebSocketStreamBase {
  protected readonly label = 'Liquidation';
  private readonly observers = new StreamObservers<LiquidityHeatmapLiquidation>('Liquidation observer error');
  private history: LiquidityHeatmapLiquidation[] = [];

  protected override onStart(client: WebsocketClient): void {
    void client.subscribeAllLiquidationOrders('usdm');
  }

  protected override onStop(): void {
    this.history = [];
  }

  protected onReconnected(): void {
    void this.client?.subscribeAllLiquidationOrders('usdm');
  }

  onLiquidation(handler: LiquidationObserver): () => void {
    return this.observers.add(handler);
  }

  getHistory(symbol: string, since: number): LiquidityHeatmapLiquidation[] {
    return this.history.filter(e => e.time >= since && symbol === (e as LiquidityHeatmapLiquidation & { symbol?: string }).symbol);
  }

  getHistoryForSymbol(symbol: string): LiquidityHeatmapLiquidation[] {
    return (this.history as (LiquidityHeatmapLiquidation & { _symbol: string })[]).filter(e => e._symbol === symbol);
  }

  protected handleMessage(data: unknown): void {
    try {
      const msg = asStreamMessage(data);
      if (!msg || textIn(msg, 'eventType', 'e') !== 'forceOrder') return;

      const order = asStreamMessage(msg['order'] ?? msg['o']);
      if (!order) return;

      const symbol = (textIn(order, 'symbol', 's') ?? '').toUpperCase();
      const side = (textIn(order, 'side', 'S') ?? '') as 'BUY' | 'SELL';
      const price = parseFloat(textIn(order, 'averagePrice', 'ap', 'price', 'p') ?? '0');
      const quantity = parseFloat(textIn(order, 'lastFilledQuantity', 'l', 'originalQuantity', 'q') ?? '0');
      const time = Number(textIn(msg, 'eventTime', 'E') ?? Date.now());

      if (!symbol || price <= 0 || quantity <= 0) return;

      const event: LiquidityHeatmapLiquidation & { _symbol: string } = { price, quantity, side, time, _symbol: symbol };

      this.history.push(event);
      if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);

      this.observers.notify(event);
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error handling liquidation message');
    }
  }
}

export const binanceLiquidationStreamService = new BinanceLiquidationStreamService();
