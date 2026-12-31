import type { AggTrade, DepthUpdate, OrderFlowSnapshot, VolumeProfile } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { ORDER_FLOW } from '../../constants/order-flow';
import { OrderBookManager } from './order-book-manager';
import { addToVolumeProfile, summarizeVolumeProfile, type VolumeByPrice } from './volume-profile';

type MetricsListener = (symbol: string, metrics: OrderFlowSnapshot) => void;

interface SymbolFlow {
  emitTimer: ReturnType<typeof setInterval>;
  cumulativeDelta: number;
  cumulativeDeltaHistory: number[];
  volumeByPrice: VolumeByPrice;
  largeBuyVolume: number;
  largeSellVolume: number;
  averagedTrades: { quantity: number; count: number };
}

const average = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

const recordDelta = (flow: SymbolFlow, trade: AggTrade): void => {
  flow.cumulativeDelta += trade.isBuyerMaker ? -trade.quantity : trade.quantity;
  flow.cumulativeDeltaHistory.push(flow.cumulativeDelta);
  if (flow.cumulativeDeltaHistory.length > ORDER_FLOW.CVD_HISTORY_BARS) flow.cumulativeDeltaHistory.shift();
};

const averageQuantityWith = ({ averagedTrades }: SymbolFlow, trade: AggTrade): number => {
  averagedTrades.quantity += trade.quantity;
  averagedTrades.count += 1;
  if (averagedTrades.count > ORDER_FLOW.AVG_OVERFLOW_THRESHOLD) {
    averagedTrades.quantity = (averagedTrades.quantity / averagedTrades.count) * ORDER_FLOW.AVG_REBALANCE_COUNT;
    averagedTrades.count = ORDER_FLOW.AVG_REBALANCE_COUNT;
  }
  return averagedTrades.quantity / averagedTrades.count;
};

const recordLargeTrade = (flow: SymbolFlow, trade: AggTrade): void => {
  const averageQuantity = averageQuantityWith(flow, trade);
  if (averageQuantity <= 0 || trade.quantity <= averageQuantity * ORDER_FLOW_DEFAULTS.LARGE_TRADE_MULTIPLIER) return;
  if (trade.isBuyerMaker) flow.largeSellVolume += trade.quantity;
  else flow.largeBuyVolume += trade.quantity;
};

const exhaustionOf = (cumulativeDeltaHistory: number[]): number => {
  if (cumulativeDeltaHistory.length < ORDER_FLOW.EXHAUSTION_LOOKBACK) return 0;

  const recent = cumulativeDeltaHistory.slice(-ORDER_FLOW.EXHAUSTION_LOOKBACK);
  const deltas = recent.slice(1).map((value, index) => value - (recent[index] ?? NaN));
  const middle = Math.floor(deltas.length / 2);
  const earlier = Math.abs(average(deltas.slice(0, middle)));
  const later = Math.abs(average(deltas.slice(middle)));
  if (earlier < ORDER_FLOW.EXHAUSTION_MIN_DELTA) return 0;

  return Math.max(0, Math.min(1, 1 - later / earlier));
};

export class MetricsComputer {
  private readonly orderBookManager = new OrderBookManager();
  private readonly flows = new Map<string, SymbolFlow>();

  constructor(private readonly onMetrics: MetricsListener) {}

  isRunning(symbol: string): boolean {
    return this.flows.has(symbol);
  }

  startForSymbol(symbol: string): void {
    if (this.isRunning(symbol)) return;
    this.flows.set(symbol, {
      emitTimer: setInterval(
        () => this.onMetrics(symbol, this.getMetrics(symbol)),
        ORDER_FLOW_DEFAULTS.METRICS_EMIT_INTERVAL_MS,
      ),
      cumulativeDelta: 0,
      cumulativeDeltaHistory: [],
      volumeByPrice: new Map(),
      largeBuyVolume: 0,
      largeSellVolume: 0,
      averagedTrades: { quantity: 0, count: 0 },
    });
  }

  stopForSymbol(symbol: string): void {
    clearInterval(this.flows.get(symbol)?.emitTimer);
    this.flows.delete(symbol);
  }

  processAggTrade(trade: AggTrade): void {
    const flow = this.flows.get(trade.symbol);
    if (!flow) return;
    recordDelta(flow, trade);
    recordLargeTrade(flow, trade);
    addToVolumeProfile(flow.volumeByPrice, trade);
  }

  processDepthUpdate(update: DepthUpdate): void {
    this.orderBookManager.processDepthUpdate(update);
  }

  getMetrics(symbol: string): OrderFlowSnapshot {
    const flow = this.flows.get(symbol);
    return {
      cvd: flow?.cumulativeDelta ?? 0,
      imbalanceRatio: this.orderBookManager.getImbalance(symbol).ratio,
      microprice: this.orderBookManager.getMicroprice(symbol),
      ...this.orderBookManager.getSpread(symbol),
      largeBuyVol: flow?.largeBuyVolume ?? 0,
      largeSellVol: flow?.largeSellVolume ?? 0,
      absorptionScore: this.orderBookManager.detectAbsorption(symbol)?.score ?? 0,
      exhaustionScore: exhaustionOf(flow?.cumulativeDeltaHistory ?? []),
      timestamp: Date.now(),
    };
  }

  getVolumeProfile(symbol: string): VolumeProfile | null {
    const flow = this.flows.get(symbol);
    return flow ? summarizeVolumeProfile(flow.volumeByPrice) : null;
  }

  stopAll(): void {
    for (const symbol of [...this.flows.keys()]) this.stopForSymbol(symbol);
    this.orderBookManager.clear();
  }
}
