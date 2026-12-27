import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { USDMClient, WebsocketClient } from 'binance';
import { vi } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSideSocket } from 'ws';

type ListenKeyResponse = Awaited<ReturnType<USDMClient['getFuturesUserDataListenKey']>>;

const LOOPBACK_HOST = '127.0.0.1';

export const pendingWorkToRun = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const createCounter = () => {
  let count = 0;
  let waiting: Array<{ target: number; resolve: () => void }> = [];
  return {
    get count(): number {
      return count;
    },
    increment: (): void => {
      count += 1;
      for (const { target, resolve } of waiting) if (count >= target) resolve();
      waiting = waiting.filter(({ target }) => count < target);
    },
    whenItReaches: (target: number): Promise<void> =>
      count >= target ? Promise.resolve() : new Promise((resolve) => waiting.push({ target, resolve })),
  };
};

export const startLocalUserStreamEndpoint = async () => {
  const refusedApiKeys = new Set<string>();
  const attemptsByApiKey = new Map<string, ReturnType<typeof createCounter>>();
  const sockets: ServerSideSocket[] = [];
  const clients = new Set<WebsocketClient>();
  const listenKeyRequests = createCounter();
  const refusals = createCounter();
  const connections = createCounter();
  const reconnections = createCounter();
  const messagesReceived = createCounter();

  const attemptsOf = (apiKey: string): ReturnType<typeof createCounter> => {
    const attempts = attemptsByApiKey.get(apiKey) ?? createCounter();
    attemptsByApiKey.set(apiKey, attempts);
    return attempts;
  };

  const upgrader = new WebSocketServer({ noServer: true });
  const server = createServer();
  server.on('upgrade', (request, socket, head) => {
    const apiKey = (request.url ?? '').slice(1).split('.')[0]!;
    attemptsOf(apiKey).increment();
    if (refusedApiKeys.has(apiKey)) {
      socket.destroy();
      return;
    }
    upgrader.handleUpgrade(request, socket, head, (webSocket) => sockets.push(webSocket));
  });
  server.listen(0, LOOPBACK_HOST);
  await once(server, 'listening');
  const url = `ws://${LOOPBACK_HOST}:${(server.address() as AddressInfo).port}`;

  const follow = (client: WebsocketClient): void => {
    if (clients.has(client)) return;
    clients.add(client);
    client.on('reconnecting', refusals.increment);
    client.on('open', connections.increment);
    client.on('reconnected', reconnections.increment);
    client.on('message', messagesReceived.increment);
  };

  vi.spyOn(WebsocketClient.prototype, 'getWsUrl').mockImplementation(async function (this: WebsocketClient) {
    follow(this);
    return url;
  });

  const listenKeyRequest = vi.spyOn(USDMClient.prototype, 'getFuturesUserDataListenKey');
  const grantListenKeysAfter = (granted: Promise<void>): void => {
    listenKeyRequest.mockImplementation(async function (this: USDMClient) {
      const { key: apiKey } = this as unknown as { key: string };
      listenKeyRequests.increment();
      const issued = listenKeyRequests.count;
      await granted;
      return { listenKey: `${apiKey}.${issued}` } as ListenKeyResponse;
    });
  };
  grantListenKeysAfter(Promise.resolve());
  const refuseListenKeys = (): void => {
    listenKeyRequest.mockImplementation(async () => {
      listenKeyRequests.increment();
      throw new Error('listen key unavailable');
    });
  };

  const liveSockets = (): ServerSideSocket[] => sockets.filter((socket) => socket.readyState === socket.OPEN);

  return {
    listenKeyRequests,
    refusals,
    connections,
    reconnections,
    messagesReceived,
    attemptsOf,
    grantListenKeysAfter,
    refuseListenKeys,
    sockets,
    liveSockets,
    refuse: (apiKey: string): void => {
      refusedApiKeys.add(apiKey);
    },
    accept: (apiKey: string): void => {
      refusedApiKeys.delete(apiKey);
    },
    send: (message: object): void => {
      for (const socket of liveSockets()) socket.send(JSON.stringify(message));
    },
    dropLiveSockets: (): void => {
      for (const socket of sockets) socket.terminate();
    },
    stop: async (): Promise<void> => {
      for (const client of clients) client.closeAll(true);
      for (const socket of sockets) socket.terminate();
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    },
  };
};
