import type { AggTrade, DepthUpdate, OrderFlowSnapshot, VolumeProfile, VolumeProfileLevel } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { ORDER_FLOW } from '../../constants/order-flow';
import { OrderBookManager } from './order-book-manager';

type MetricsListener = (symbol: string, metrics: OrderFlowSnapshot) => void;

interface CVDState {
  value: number;
  history: number[];
}

export class MetricsComputer {
  private orderBookManager = new OrderBookManager();
  private cvdStates = new Map<string, CVDState>();
  private volumeProfiles = new Map<string, Map<number, { buy: number; sell: number }>>();
  private emitTimers = new Map<string, ReturnType<typeof setInterval>>();
  private largeBuyVol = new Map<string, number>();
  private largeSellVol = new Map<string, number>();
  private avgTradeQty = new Map<string, { sum: number; count: number }>();

  constructor(private readonly onMetrics: MetricsListener) {}

  isRunning(symbol: string): boolean {
    return this.emitTimers.has(symbol);
  }

  startForSymbol(symbol: string): void {
    if (this.isRunning(symbol)) return;

    this.cvdStates.set(symbol, { value: 0, history: [] });
    this.volumeProfiles.set(symbol, new Map());
    this.largeBuyVol.set(symbol, 0);
    this.largeSellVol.set(symbol, 0);
    this.avgTradeQty.set(symbol, { sum: 0, count: 0 });

    const timer = setInterval(() => {
      this.onMetrics(symbol, this.getMetrics(symbol));
    }, ORDER_FLOW_DEFAULTS.METRICS_EMIT_INTERVAL_MS);

    this.emitTimers.set(symbol, timer);
  }

  stopForSymbol(symbol: string): void {
    const timer = this.emitTimers.get(symbol);
    if (timer) clearInterval(timer);
    this.emitTimers.delete(symbol);
    this.cvdStates.delete(symbol);
    this.volumeProfiles.delete(symbol);
    this.largeBuyVol.delete(symbol);
    this.largeSellVol.delete(symbol);
    this.avgTradeQty.delete(symbol);
  }

  processAggTrade(trade: AggTrade): void {
    const symbol = trade.symbol;
    const cvdState = this.cvdStates.get(symbol);
    if (!cvdState) return;

    const delta = trade.isBuyerMaker ? -trade.quantity : trade.quantity;
    cvdState.value += delta;
    cvdState.history.push(cvdState.value);

    if (cvdState.history.length > ORDER_FLOW.CVD_HISTORY_BARS) {
      cvdState.history.shift();
    }

    const avg = this.avgTradeQty.get(symbol);
    if (avg) {
      avg.sum += trade.quantity;
      avg.count += 1;
      if (avg.count > ORDER_FLOW.AVG_OVERFLOW_THRESHOLD) {
        avg.sum = (avg.sum / avg.count) * ORDER_FLOW.AVG_REBALANCE_COUNT;
        avg.count = ORDER_FLOW.AVG_REBALANCE_COUNT;
      }
    }

    const avgQty = avg && avg.count > 0 ? avg.sum / avg.count : 0;
    const isLarge = avgQty > 0 && trade.quantity > avgQty * ORDER_FLOW_DEFAULTS.LARGE_TRADE_MULTIPLIER;

    if (isLarge) {
      if (trade.isBuyerMaker) {
        this.largeSellVol.set(symbol, (this.largeSellVol.get(symbol) ?? 0) + trade.quantity);
      } else {
        this.largeBuyVol.set(symbol, (this.largeBuyVol.get(symbol) ?? 0) + trade.quantity);
      }
    }

    const profile = this.volumeProfiles.get(symbol);
    if (profile) {
      const tickSize = ORDER_FLOW.DEFAULT_TICK_SIZE;
      const bucket = Math.round(trade.price / tickSize) * tickSize;
      const existing = profile.get(bucket) ?? { buy: 0, sell: 0 };
      if (trade.isBuyerMaker) existing.sell += trade.quantity;
      else existing.buy += trade.quantity;
      profile.set(bucket, existing);

      if (profile.size > ORDER_FLOW.VOLUME_PROFILE_MAX_LEVELS) {
        const entries = Array.from(profile.entries());
        entries.sort((a, b) => (a[1].buy + a[1].sell) - (b[1].buy + b[1].sell));
        const toRemove = entries.slice(0, entries.length - ORDER_FLOW.VOLUME_PROFILE_MAX_LEVELS);
        for (const [key] of toRemove) profile.delete(key);
      }
    }
  }

  processDepthUpdate(update: DepthUpdate): void {
    this.orderBookManager.processDepthUpdate(update);
  }

  getMetrics(symbol: string): OrderFlowSnapshot {
    const imbalance = this.orderBookManager.getImbalance(symbol);
    const { spread, spreadPercent } = this.orderBookManager.getSpread(symbol);
    const microprice = this.orderBookManager.getMicroprice(symbol);
    const cvdState = this.cvdStates.get(symbol);
    const absorption = this.orderBookManager.detectAbsorption(symbol);

    return {
      cvd: cvdState?.value ?? 0,
      imbalanceRatio: imbalance.ratio,
      microprice,
      spread,
      spreadPercent,
      largeBuyVol: this.largeBuyVol.get(symbol) ?? 0,
      largeSellVol: this.largeSellVol.get(symbol) ?? 0,
      absorptionScore: absorption?.score ?? 0,
      exhaustionScore: this.computeExhaustion(symbol),
      timestamp: Date.now(),
    };
  }

  getVolumeProfile(symbol: string): VolumeProfile | null {
    const profile = this.volumeProfiles.get(symbol);
    if (!profile || profile.size === 0) return null;

    const levels: VolumeProfileLevel[] = [];
    let totalVolume = 0;

    for (const [price, vol] of profile) {
      const volume = vol.buy + vol.sell;
      levels.push({ price, volume, buyVolume: vol.buy, sellVolume: vol.sell });
      totalVolume += volume;
    }

    levels.sort((a, b) => b.volume - a.volume);
    const firstLevel = levels[0];
    if (!firstLevel) return null;
    const poc = firstLevel.price;

    levels.sort((a, b) => a.price - b.price);

    let valueAreaVolume = 0;
    const targetVolume = totalVolume * ORDER_FLOW.VALUE_AREA_COVERAGE;
    const sortedByVol = [...levels].sort((a, b) => b.volume - a.volume);
    const valueAreaPrices: number[] = [];

    for (const level of sortedByVol) {
      if (valueAreaVolume >= targetVolume) break;
      valueAreaVolume += level.volume;
      valueAreaPrices.push(level.price);
    }

    const valueAreaHigh = Math.max(...valueAreaPrices);
    const valueAreaLow = Math.min(...valueAreaPrices);

    return { levels, poc, valueAreaHigh, valueAreaLow };
  }

  private computeExhaustion(symbol: string): number {
    const cvdState = this.cvdStates.get(symbol);
    if (!cvdState || cvdState.history.length < ORDER_FLOW.EXHAUSTION_LOOKBACK) return 0;

    const recent = cvdState.history.slice(-ORDER_FLOW.EXHAUSTION_LOOKBACK);
    const deltas: number[] = [];
    for (let i = 1; i < recent.length; i++) {
      deltas.push(recent[i]! - recent[i - 1]!);
    }

    if (deltas.length < 2) return 0;

    const firstHalf = deltas.slice(0, Math.floor(deltas.length / 2));
    const secondHalf = deltas.slice(Math.floor(deltas.length / 2));

    const avgFirst = firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length;
    const avgSecond = secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length;

    if (Math.abs(avgFirst) < ORDER_FLOW.EXHAUSTION_MIN_DELTA) return 0;

    const tapering = 1 - Math.abs(avgSecond) / Math.abs(avgFirst);
    return Math.max(0, Math.min(1, tapering));
  }

  stopAll(): void {
    const symbols = Array.from(this.emitTimers.keys());
    for (const symbol of symbols) {
      this.stopForSymbol(symbol);
    }
    this.orderBookManager.clear();
  }
}
