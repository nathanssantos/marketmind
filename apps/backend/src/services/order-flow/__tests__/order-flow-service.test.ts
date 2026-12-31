import type { AggTrade, DepthUpdate } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const streams = vi.hoisted(() => ({
  trades: { subscribe: vi.fn(), onAggTradeUpdate: vi.fn() },
  depth: { subscribe: vi.fn(), onDepthUpdate: vi.fn() },
  socket: { hasOrderFlowViewers: vi.fn(), emitOrderFlowMetrics: vi.fn() },
}));

vi.mock('../../binance/binance-agg-trade-stream', () => ({ binanceAggTradeStreamService: streams.trades }));
vi.mock('../../binance/binance-depth-stream', () => ({ binanceDepthStreamService: streams.depth }));
vi.mock('../../websocket', () => ({ getWebSocketService: () => streams.socket }));

import { OrderFlowService } from '../order-flow-service';

const SYMBOL = 'BTCUSDT';

const TRADE: AggTrade = {
  tradeId: 1, symbol: SYMBOL, price: 50_000, quantity: 2, quoteQuantity: 100_000, isBuyerMaker: false, timestamp: 1_780_000_000_000, marketType: 'FUTURES',
};

const BOOK: DepthUpdate = {
  symbol: SYMBOL, bids: [{ price: 50_000, quantity: 3 }], asks: [{ price: 50_002, quantity: 1 }], lastUpdateId: 1, timestamp: 1_780_000_000_000,
};

describe('OrderFlowService', () => {
  let service: OrderFlowService;

  const receive = (): void => {
    for (const [onTrade] of streams.trades.onAggTradeUpdate.mock.calls) onTrade(TRADE);
    for (const [onBook] of streams.depth.onDepthUpdate.mock.calls) onBook(BOOK);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    streams.socket.hasOrderFlowViewers.mockReturnValue(true);
    service = new OrderFlowService();
  });

  afterEach(() => {
    service.stop();
    vi.useRealTimers();
  });

  it('sends the metrics of a watched symbol, built from its trades and its book', () => {
    service.watch(SYMBOL);
    receive();

    vi.advanceTimersByTime(ORDER_FLOW_DEFAULTS.METRICS_EMIT_INTERVAL_MS);

    expect(streams.trades.subscribe).toHaveBeenCalledWith(SYMBOL);
    expect(streams.depth.subscribe).toHaveBeenCalledWith(SYMBOL);
    expect(streams.socket.emitOrderFlowMetrics.mock.calls).toEqual([[SYMBOL, expect.objectContaining({ cvd: 2, spread: 2, imbalanceRatio: 0.5 })]]);
    expect(service.getVolumeProfile(SYMBOL)?.poc).toBe(TRADE.price);
  });

  it('counts each trade once when a second viewer opens the same symbol', () => {
    service.watch(SYMBOL);
    service.watch(SYMBOL);
    receive();

    vi.advanceTimersByTime(ORDER_FLOW_DEFAULTS.METRICS_EMIT_INTERVAL_MS);

    expect(streams.socket.emitOrderFlowMetrics.mock.calls).toEqual([[SYMBOL, expect.objectContaining({ cvd: 2 })]]);
  });

  it('stops when nobody is looking at the symbol anymore', () => {
    service.watch(SYMBOL);
    streams.socket.hasOrderFlowViewers.mockReturnValue(false);

    vi.advanceTimersByTime(ORDER_FLOW_DEFAULTS.METRICS_EMIT_INTERVAL_MS);

    expect(service.isWatching(SYMBOL)).toBe(false);
    expect(streams.socket.emitOrderFlowMetrics).not.toHaveBeenCalled();
    expect(service.getVolumeProfile(SYMBOL)).toBeNull();
  });
});
