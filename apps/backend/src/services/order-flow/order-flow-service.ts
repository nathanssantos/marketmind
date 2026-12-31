import type { VolumeProfile } from '@marketmind/types';
import { binanceAggTradeStreamService } from '../binance/binance-agg-trade-stream';
import { binanceDepthStreamService } from '../binance/binance-depth-stream';
import { getWebSocketService } from '../websocket';
import { MetricsComputer } from './metrics-computer';

export class OrderFlowService {
  private isListening = false;
  private readonly metricsComputer = new MetricsComputer((symbol, metrics) => {
    const wsService = getWebSocketService();
    if (wsService?.hasOrderFlowViewers(symbol)) wsService.emitOrderFlowMetrics(symbol, metrics);
    else this.metricsComputer.stopForSymbol(symbol);
  });

  watch(symbol: string): void {
    this.listen();
    this.metricsComputer.startForSymbol(symbol);
    binanceAggTradeStreamService.subscribe(symbol);
    binanceDepthStreamService.subscribe(symbol);
  }

  isWatching(symbol: string): boolean {
    return this.metricsComputer.isRunning(symbol);
  }

  getVolumeProfile(symbol: string): VolumeProfile | null {
    return this.metricsComputer.getVolumeProfile(symbol);
  }

  stop(): void {
    this.metricsComputer.stopAll();
  }

  private listen(): void {
    if (this.isListening) return;
    this.isListening = true;
    binanceAggTradeStreamService.onAggTradeUpdate((trade) => this.metricsComputer.processAggTrade(trade));
    binanceDepthStreamService.onDepthUpdate((update) => {
      if (this.metricsComputer.isRunning(update.symbol)) this.metricsComputer.processDepthUpdate(update);
    });
  }
}

export const orderFlowService = new OrderFlowService();
