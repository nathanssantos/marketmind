import type { BinanceKlineStreamBase } from '../../services/binance/binance-kline-stream-base';
import { binanceFuturesKlineStreamService, binanceKlineStreamService } from '../../services/binance/binance-kline-stream';
import { isCustomSymbol } from '../../services/custom-symbols/custom-symbol-registry';
import { getWebSocketService } from '../../services/websocket';
import { demoOrProtectedProcedure } from '../../trpc';
import { klineSeriesSchema } from './shared';

const streamProcedure = (action: 'subscribe' | 'unsubscribe', doneMessage: string) =>
  demoOrProtectedProcedure.input(klineSeriesSchema).mutation(({ input: { symbol, interval, marketType } }) => {
    if (!isCustomSymbol(symbol)) {
      const stream: BinanceKlineStreamBase = marketType === 'FUTURES' ? binanceFuturesKlineStreamService : binanceKlineStreamService;
      stream[action](symbol, interval);
    }
    return { success: true, message: `${doneMessage} ${symbol}@${interval} (${marketType})` };
  });

export const subscriptionProcedures = {
  subscribe: streamProcedure('subscribe', 'Subscribed to'),
  unsubscribe: streamProcedure('unsubscribe', 'Unsubscribed from'),
  subscribeStream: streamProcedure('subscribe', 'Subscribed to real-time stream'),
  unsubscribeStream: streamProcedure('unsubscribe', 'Unsubscribed from real-time stream'),
  getActiveSymbols: demoOrProtectedProcedure.query(() => getWebSocketService()?.getActivelyViewedSymbols() ?? []),
};
