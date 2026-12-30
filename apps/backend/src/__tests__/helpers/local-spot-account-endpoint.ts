import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebsocketClient } from 'binance';
import { vi } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSideSocket } from 'ws';

const LOOPBACK_HOST = '127.0.0.1';
const KEY_REFUSED = { code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' };

interface AccountRequest {
  id: number;
  method: string;
  params: { apiKey: string; signature: string; timestamp: number };
}

export const startLocalSpotAccountEndpoint = async () => {
  const requests: AccountRequest[] = [];
  const sockets: ServerSideSocket[] = [];
  const following = new Set<ServerSideSocket>();
  let refusesTheKey = false;

  const server = createServer();
  const upgrader = new WebSocketServer({ server });
  upgrader.on('connection', (socket) => {
    sockets.push(socket);
    socket.on('message', (raw) => {
      const request = JSON.parse(String(raw)) as AccountRequest;
      requests.push(request);
      if (refusesTheKey) {
        socket.send(JSON.stringify({ id: request.id, status: 401, error: KEY_REFUSED }));
        return;
      }
      following.add(socket);
      socket.send(JSON.stringify({ id: request.id, status: 200, result: { subscriptionId: 0 } }));
    });
  });
  server.listen(0, LOOPBACK_HOST);
  await once(server, 'listening');
  const url = `ws://${LOOPBACK_HOST}:${(server.address() as AddressInfo).port}`;

  const clients = new Set<WebsocketClient>();
  vi.spyOn(WebsocketClient.prototype, 'getWsUrl').mockImplementation(async function (this: WebsocketClient) {
    clients.add(this);
    return url;
  });

  const liveSockets = (): ServerSideSocket[] => sockets.filter((socket) => socket.readyState === socket.OPEN);

  return {
    requests,
    liveSockets,
    refuseTheKey: (refuses = true): void => {
      refusesTheKey = refuses;
    },
    send: (event: object): void => {
      for (const socket of liveSockets()) if (following.has(socket)) socket.send(JSON.stringify({ subscriptionId: 0, event }));
    },
    dropLiveSockets: (): void => {
      for (const socket of sockets) socket.terminate();
    },
    stop: async (): Promise<void> => {
      for (const client of clients) client.closeAll(true);
      for (const socket of sockets) socket.terminate();
      upgrader.close();
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    },
  };
};
