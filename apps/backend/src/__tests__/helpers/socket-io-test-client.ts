import WebSocket from 'ws';

const ENGINE_IO_PROTOCOL_VERSION = 4;
const ENGINE_OPEN_PACKET = '0';
const ENGINE_PING_PACKET = '2';
const ENGINE_PONG_PACKET = '3';
const SOCKET_CONNECT_PACKET = '40';
const SOCKET_EVENT_PACKET = '42';
const LOOPBACK_HOST = '127.0.0.1';

export interface ReceivedSocketEvent {
  event: string;
  payload: unknown;
}

export interface SocketIoTestClient {
  emit: (event: string, payload: unknown) => void;
  drop: () => void;
  received: ReceivedSocketEvent[];
}

export const connectSocketIoTestClient = (port: number, cookie?: string): Promise<SocketIoTestClient> =>
  new Promise((resolve, reject) => {
    const received: ReceivedSocketEvent[] = [];
    const ws = new WebSocket(
      `ws://${LOOPBACK_HOST}:${port}/socket.io/?EIO=${ENGINE_IO_PROTOCOL_VERSION}&transport=websocket`,
      { headers: cookie ? { cookie } : {} },
    );

    ws.on('error', reject);
    ws.on('message', (raw) => {
      const packet = raw.toString();
      if (packet === ENGINE_PING_PACKET) {
        ws.send(ENGINE_PONG_PACKET);
        return;
      }
      if (packet.startsWith(SOCKET_EVENT_PACKET)) {
        const [event, payload] = JSON.parse(packet.slice(SOCKET_EVENT_PACKET.length)) as [string, unknown];
        received.push({ event, payload });
        return;
      }
      if (packet.startsWith(SOCKET_CONNECT_PACKET)) {
        resolve({
          emit: (event, payload) => ws.send(`${SOCKET_EVENT_PACKET}${JSON.stringify([event, payload])}`),
          drop: () => ws.terminate(),
          received,
        });
        return;
      }
      if (packet.startsWith(ENGINE_OPEN_PACKET)) ws.send(SOCKET_CONNECT_PACKET);
    });
  });
