import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { CLIENT_TO_SERVER_EVENTS, SERVER_TO_CLIENT_EVENTS, type SetupDetectedPayload } from '@marketmind/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initializeWebSocket, type WebSocketService } from '../../services/websocket';
import { ROOM_HANDLERS } from '../../services/websocket-rooms';
import { connectSocketIoTestClient } from '../helpers/socket-io-test-client';
import { setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser } from '../helpers/test-fixtures';

const LOOPBACK_HOST = '127.0.0.1';
const ANY_FREE_PORT = 0;

const signal: SetupDetectedPayload = {
  symbol: 'BTCUSDT',
  interval: '4h',
  setup: {
    id: 'signal-1',
    setupType: 'strong-candle-breakout',
    direction: 'LONG',
    entryPrice: 100,
    stopLoss: 95,
    takeProfit: null,
    detectedAt: new Date(0),
  },
};

let service: WebSocketService;
let port: number;

beforeAll(async () => {
  await setupTestDatabase();
  const httpServer = createServer();
  service = initializeWebSocket(httpServer, ROOM_HANDLERS);
  await new Promise<void>((resolve) => httpServer.listen(ANY_FREE_PORT, LOOPBACK_HOST, resolve));
  port = (httpServer.address() as AddressInfo).port;
});

afterAll(async () => {
  await service.getIO().close();
  await teardownTestDatabase();
});

describe('user presence on the socket', () => {
  it('is true only while the user has the app open, and the signal alert arrives', async () => {
    const { user, session } = await createAuthenticatedUser();
    expect(service.hasUserConnected(user.id)).toBe(false);

    const app = await connectSocketIoTestClient(port, `session=${session.id}`);
    app.emit(CLIENT_TO_SERVER_EVENTS.subscribeSetups, user.id);
    await vi.waitFor(() => expect(service.hasUserConnected(user.id)).toBe(true));

    service.emitSetupDetected(user.id, signal);
    await vi.waitFor(() =>
      expect(app.received).toContainEqual({
        event: SERVER_TO_CLIENT_EVENTS.setupDetected,
        payload: expect.objectContaining({ symbol: 'BTCUSDT' }),
      }),
    );

    app.drop();
    await vi.waitFor(() => expect(service.hasUserConnected(user.id)).toBe(false));
  });
});
