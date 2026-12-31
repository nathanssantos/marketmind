import { WebsocketClient, getWsKeyForProductGroup } from 'binance';
import { vi } from 'vitest';
import { BinancePriceStreamService } from '../../services/binance/binance-price-stream';
import { positionMonitorService } from '../../services/position-monitor';

export type SdkStreamMarket = Parameters<typeof getWsKeyForProductGroup>[0];

interface StreamTick {
  symbol: string;
  from: SdkStreamMarket;
  price: number;
}

interface StreamRequest {
  connection: string;
  method: 'SUBSCRIBE' | 'UNSUBSCRIBE';
  params: string[];
}

interface FakeSocket {
  readyState: number;
  send: (message: string) => void;
  close: () => void;
  terminate: () => void;
}

interface SdkClient {
  connect(connection: string): Promise<unknown>;
  connectToWsUrl(url: string, connection: string): FakeSocket;
  onWsOpen(event: object, connection: string, url: string, socket: FakeSocket): Promise<void>;
  onWsClose(event: object, connection: string): void;
  onWsMessage(frame: { type: 'message'; data: string }, connection: string, socket: undefined): void;
}

interface ProcessesTicks {
  processPriceUpdate(update: unknown): Promise<void>;
}

const TRADE_TIME = 1_780_000_000_000;
const STREAM_NAME = 'aggTrade';

export const connectionOf = (market: SdkStreamMarket): string => getWsKeyForProductGroup(market, STREAM_NAME);

export interface PriceStreamHarness {
  requests: StreamRequest[];
  openStreams: () => string[];
  start: (stream?: BinancePriceStreamService) => Promise<BinancePriceStreamService>;
  deliver: (stream: BinancePriceStreamService, ticks: StreamTick[]) => Promise<void>;
  receive: (ticks: StreamTick[]) => Promise<void>;
  loseConnection: (stream: BinancePriceStreamService, market: SdkStreamMarket) => void;
  reconnect: (stream: BinancePriceStreamService, market: SdkStreamMarket) => Promise<void>;
  stopAll: () => void;
}

export const createPriceStreamHarness = (): PriceStreamHarness => {
  const sdkClients = new Map<BinancePriceStreamService, SdkClient>();
  const requests: StreamRequest[] = [];
  const streamsByConnection = new Map<string, Set<string>>();

  const receiveRequest = (connection: string, message: string): void => {
    const { method, params } = JSON.parse(message) as Pick<StreamRequest, 'method' | 'params'>;
    requests.push({ connection, method, params });
    const streams = streamsByConnection.get(connection) ?? new Set<string>();
    streamsByConnection.set(connection, streams);
    for (const name of params) {
      if (method === 'SUBSCRIBE') streams.add(name);
      else streams.delete(name);
    }
  };

  const openFakeSocket = function (this: SdkClient, url: string, connection: string): FakeSocket {
    const socket: FakeSocket = {
      readyState: 1,
      send: (message) => receiveRequest(connection, message),
      close: () => { socket.readyState = 3; },
      terminate: () => { socket.readyState = 3; },
    };
    queueMicrotask(() => void this.onWsOpen({}, connection, url, socket));
    return socket;
  };

  const sdkClientOf = (stream: BinancePriceStreamService): SdkClient => {
    const sdkClient = sdkClients.get(stream);
    if (!sdkClient) throw new Error('The price stream was not started by this harness');
    return sdkClient;
  };

  const start = async (stream = new BinancePriceStreamService()): Promise<BinancePriceStreamService> => {
    vi.spyOn(WebsocketClient.prototype as unknown as SdkClient, 'connectToWsUrl').mockImplementation(openFakeSocket);
    const listeners = vi.spyOn(WebsocketClient.prototype, 'on');
    const reconciled = vi.spyOn(stream, 'reconcileSubscriptions');
    stream.start(positionMonitorService);
    sdkClients.set(stream, listeners.mock.contexts.at(-1) as unknown as SdkClient);
    await reconciled.mock.results[0]?.value;
    return stream;
  };

  const deliver = async (stream: BinancePriceStreamService, ticks: StreamTick[]): Promise<void> => {
    const sdkClient = sdkClientOf(stream);
    const processed = vi.spyOn(stream as unknown as ProcessesTicks, 'processPriceUpdate');
    const rowWrites = vi.spyOn(positionMonitorService, 'updatePrice');

    for (const { symbol, from, price } of ticks) {
      const trade = { e: STREAM_NAME, E: TRADE_TIME, s: symbol, a: 1, p: String(price), q: '1', f: 1, l: 1, T: TRADE_TIME, m: false };
      sdkClient.onWsMessage(
        { type: 'message', data: JSON.stringify({ stream: `${symbol.toLowerCase()}@${STREAM_NAME}`, data: trade }) },
        connectionOf(from),
        undefined,
      );
    }

    await Promise.all([...processed.mock.results, ...rowWrites.mock.results].map((call) => call.value));
  };

  return {
    requests,
    openStreams: () =>
      [...streamsByConnection].flatMap(([connection, streams]) => [...streams].map((name) => `${connection} ${name}`)).sort(),
    start,
    deliver,
    receive: async (ticks) => deliver(await start(), ticks),
    loseConnection: (stream, market) => {
      streamsByConnection.delete(connectionOf(market));
      sdkClientOf(stream).onWsClose({}, connectionOf(market));
    },
    reconnect: async (stream, market) => {
      await sdkClientOf(stream).connect(connectionOf(market));
    },
    stopAll: () => {
      for (const stream of sdkClients.keys()) stream.stop();
      sdkClients.clear();
      streamsByConnection.clear();
      requests.length = 0;
    },
  };
};
