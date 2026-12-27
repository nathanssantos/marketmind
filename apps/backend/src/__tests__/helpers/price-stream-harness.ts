import { WebsocketClient, getWsKeyForProductGroup } from 'binance';
import { vi } from 'vitest';
import { BinancePriceStreamService } from '../../services/binance-price-stream';
import { positionMonitorService } from '../../services/position-monitor';

export type SdkStreamMarket = Parameters<typeof getWsKeyForProductGroup>[0];

export interface StreamTick {
  symbol: string;
  from: SdkStreamMarket;
  price: number;
}

interface ReceivesStreamFrames {
  onWsMessage(frame: { type: 'message'; data: string }, wsKey: string, socket: undefined): void;
}

interface ProcessesTicks {
  processPriceUpdate(update: unknown): Promise<void>;
}

const TRADE_TIME = 1_780_000_000_000;

export interface PriceStreamHarness {
  start: () => Promise<BinancePriceStreamService>;
  deliver: (stream: BinancePriceStreamService, ticks: StreamTick[]) => Promise<void>;
  receive: (ticks: StreamTick[]) => Promise<void>;
  stopAll: () => void;
}

export const createPriceStreamHarness = (): PriceStreamHarness => {
  const sdkClients = new Map<BinancePriceStreamService, ReceivesStreamFrames>();

  const start = async (): Promise<BinancePriceStreamService> => {
    vi.spyOn(WebsocketClient.prototype, 'subscribeAggregateTrades').mockResolvedValue(undefined);
    const listeners = vi.spyOn(WebsocketClient.prototype, 'on');
    const stream = new BinancePriceStreamService();
    const reconciled = vi.spyOn(stream, 'reconcileSubscriptions');
    stream.start();
    sdkClients.set(stream, listeners.mock.contexts.at(-1) as unknown as ReceivesStreamFrames);
    await reconciled.mock.results[0]?.value;
    return stream;
  };

  const deliver = async (stream: BinancePriceStreamService, ticks: StreamTick[]): Promise<void> => {
    const sdkClient = sdkClients.get(stream);
    if (!sdkClient) throw new Error('The price stream was not started by this harness');
    const processed = vi.spyOn(stream as unknown as ProcessesTicks, 'processPriceUpdate');
    const rowWrites = vi.spyOn(positionMonitorService, 'updatePrice');

    for (const { symbol, from, price } of ticks) {
      const trade = { e: 'aggTrade', E: TRADE_TIME, s: symbol, a: 1, p: String(price), q: '1', f: 1, l: 1, T: TRADE_TIME, m: false };
      sdkClient.onWsMessage(
        { type: 'message', data: JSON.stringify({ stream: `${symbol.toLowerCase()}@aggTrade`, data: trade }) },
        getWsKeyForProductGroup(from, 'aggTrade'),
        undefined,
      );
    }

    await Promise.all([...processed.mock.results, ...rowWrites.mock.results].map((call) => call.value));
  };

  return {
    start,
    deliver,
    receive: async (ticks) => deliver(await start(), ticks),
    stopAll: () => {
      for (const stream of sdkClients.keys()) stream.stop();
      sdkClients.clear();
    },
  };
};
