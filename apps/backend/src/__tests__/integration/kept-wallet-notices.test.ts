import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppNotificationPayload, RiskAlertPayload, TradeNotificationPayload } from '@marketmind/types';
import { ROOMS } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { tradeExecutions } from '../../db/schema';
import { WebSocketService } from '../../services/websocket';
import { ROOM_HANDLERS } from '../../services/websocket-rooms';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const NOTICES_KEPT = 20;
const MAX_AGE_MS = 1000 * 60 * 60 * 12;
const PROBE = 'PROBE';

const ENGINE_OPEN = '0';
const ENGINE_PING = '2';
const ENGINE_PONG = '3';
const SOCKET_CONNECT = '40';
const SOCKET_EVENT = '42';

const warning = (title: string): AppNotificationPayload => ({ type: 'warning', title, message: title });

const alert = (fields: Partial<RiskAlertPayload>): RiskAlertPayload => ({
  type: 'ENTRY_PROTECTION_FAILED', level: 'critical', message: 'alert', timestamp: 1, ...fields,
});

const tradeNotice = (fields: Partial<TradeNotificationPayload>, executionId = 'execution-1'): TradeNotificationPayload => ({
  type: 'POSITION_CLOSED', title: 'Closed', body: 'body', urgency: 'critical', data: { executionId, symbol: 'BTCUSDT', side: 'LONG' }, ...fields,
});

interface AppWindow {
  joinWallet: (walletId?: string) => Promise<void>;
  joinPositions: (walletId?: string) => Promise<void>;
  titles: () => string[];
  events: () => string[];
  settled: () => Promise<void>;
  close: () => Promise<void>;
}

describe('notices raised while no window listens to the wallet', () => {
  let server: Server;
  let service: WebSocketService;
  let windows: AppWindow[];
  let walletId: string;
  let otherWalletId: string;
  let cookie: string;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    const { user, session } = await createAuthenticatedUser();
    walletId = (await createTestWallet({ userId: user.id })).id;
    otherWalletId = (await createTestWallet({ userId: user.id })).id;
    cookie = `session=${session.id}`;
    windows = [];
    server = createServer();
    service = new WebSocketService(server, ROOM_HANDLERS);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    for (const window of windows) await window.close();
    await service.getIO().close();
  });

  const until = async (isTrue: () => boolean): Promise<void> => {
    while (!isTrue()) await new Promise((resolve) => setImmediate(resolve));
  };

  const openWindow = async (): Promise<AppWindow> => {
    const probe = `${PROBE}${windows.length}`;
    const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie } });
    const received: Array<[string, { title?: string; message?: string }]> = [];
    let isConnected = false;
    let probesAnswered = 0;

    socket.on('message', (raw) => {
      const frame = String(raw);
      if (frame === ENGINE_PING) return socket.send(ENGINE_PONG);
      if (frame.startsWith(SOCKET_CONNECT)) { isConnected = true; return; }
      if (frame.startsWith(ENGINE_OPEN)) return socket.send(SOCKET_CONNECT);
      if (!frame.startsWith(SOCKET_EVENT)) return;
      const event = JSON.parse(frame.slice(SOCKET_EVENT.length)) as [string, { title?: string; message?: string }];
      if (event[0] === 'bookTicker:update') probesAnswered += 1;
      else received.push(event);
    });
    await until(() => isConnected);

    const send = (event: string, payload: string): void => socket.send(`${SOCKET_EVENT}${JSON.stringify([event, payload])}`);
    const settled = async (): Promise<void> => {
      const answeredBefore = probesAnswered;
      const room = ROOMS.orderFlowMetrics(`${probe}-${answeredBefore}`);
      send('subscribe:orderFlowMetrics', `${probe}-${answeredBefore}`);
      await until(() => service.getIO().sockets.adapter.rooms.has(room));
      service.getIO().to(room).emit('bookTicker:update', {} as never);
      await until(() => probesAnswered > answeredBefore);
    };
    const join = async (event: string, walletId: string): Promise<void> => {
      send(event, walletId);
      await settled();
      await Promise.all(resultsOf('canJoin'));
      await settled();
      await Promise.all(resultsOf('deliverKeptNotices'));
      await settled();
    };

    const window: AppWindow = {
      joinWallet: (joined = walletId) => join('subscribe:wallet', joined),
      joinPositions: (joined = walletId) => join('subscribe:positions', joined),
      titles: () => received.map(([, payload]) => payload.title ?? payload.message ?? ''),
      events: () => received.map(([event]) => event),
      settled,
      close: async () => {
        if (socket.readyState === WebSocket.CLOSED) return;
        const closed = once(socket, 'close');
        socket.close();
        await closed;
      },
    };
    windows.push(window);
    return window;
  };

  const resultsOf = (method: 'canJoin' | 'deliverKeptNotices'): Array<Promise<unknown>> => {
    const spied = service as unknown as Record<string, { mock: { results: Array<{ value: Promise<unknown> }> } }>;
    return (spied[method]?.mock.results ?? []).map(({ value }) => value);
  };

  beforeEach(() => {
    vi.spyOn(service, 'deliverKeptNotices');
    vi.spyOn(service as unknown as { canJoin: () => Promise<boolean> }, 'canJoin');
  });

  const openExecution = async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id });
    return createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'open' });
  };

  const closeExecution = async (id: string): Promise<void> => {
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, id));
  };

  it('arrive once, oldest first, when a window joins', async () => {
    service.emitNotification(walletId, warning('first'));
    service.emitNotification(walletId, { ...warning('second'), type: 'error' });
    const window = await openWindow();

    await window.joinWallet();
    await window.joinWallet();

    expect(window.titles()).toEqual(['first', 'second']);
  });

  it('are not kept when they only report success or information', async () => {
    service.emitNotification(walletId, { ...warning('success'), type: 'success' });
    service.emitNotification(walletId, { ...warning('info'), type: 'info' });
    service.emitTradeNotification(walletId, tradeNotice({ urgency: 'normal' }));
    const window = await openWindow();

    await window.joinWallet();
    await window.joinPositions();

    expect(window.titles()).toEqual([]);
  });

  it('go to one of two windows that join together, and to it alone', async () => {
    const execution = await openExecution();
    service.emitRiskAlert(walletId, alert({ message: 'kept', positionId: execution.id }));
    const [first, second] = [await openWindow(), await openWindow()];

    await Promise.all([first.joinWallet(), second.joinWallet()]);

    expect([...first.titles(), ...second.titles()]).toEqual(['kept']);
  });

  it('are not kept while a window is open, not even for one that joins later', async () => {
    const first = await openWindow();
    await first.joinWallet();
    service.emitNotification(walletId, warning('live'));
    await first.settled();
    const second = await openWindow();

    await second.joinWallet();

    expect({ first: first.titles(), second: second.titles() }).toEqual({ first: ['live'], second: [] });
  });

  it('are kept again after the last window closes', async () => {
    const first = await openWindow();
    await first.joinWallet();
    await first.close();
    await until(() => service.getActiveRooms('wallet:').length === 0);
    service.emitNotification(walletId, warning('after the window closed'));
    const second = await openWindow();

    await second.joinWallet();

    expect(second.titles()).toEqual(['after the window closed']);
  });

  it('wait for the room they were sent to', async () => {
    service.emitNotification(walletId, warning('wallet room'));
    service.emitTradeNotification(walletId, tradeNotice({ title: 'positions room' }));
    const window = await openWindow();

    await window.joinWallet();
    expect(window.titles()).toEqual(['wallet room']);

    await window.joinPositions();
    expect(window.events()).toEqual(['notification', 'trade:notification']);
  });

  it('never reach a window of another wallet', async () => {
    service.emitNotification(walletId, warning('of wallet a'));
    const other = await openWindow();
    await other.joinWallet(otherWalletId);
    expect(other.titles()).toEqual([]);

    const own = await openWindow();
    await own.joinWallet();
    expect(own.titles()).toEqual(['of wallet a']);
  });

  it('are limited per wallet, and the oldest that is not critical goes first', async () => {
    const warnings = Array.from({ length: NOTICES_KEPT }, (_, index) => `warning ${index}`);
    service.emitNotification(otherWalletId, warning('of wallet b'));
    service.emitRiskAlert(walletId, alert({ message: 'critical, the oldest of all' }));
    for (const title of warnings) service.emitNotification(walletId, warning(title));
    const window = await openWindow();

    await window.joinWallet();
    await window.joinWallet(otherWalletId);

    expect(window.titles()).toEqual(['critical, the oldest of all', ...warnings.slice(1), 'of wallet b']);
  });

  it('give up the oldest one when all of them are critical', async () => {
    const criticals = Array.from({ length: NOTICES_KEPT + 1 }, (_, index) => `critical ${index}`);
    for (const message of criticals) service.emitRiskAlert(walletId, alert({ message }));
    const window = await openWindow();

    await window.joinWallet();

    expect(window.titles()).toEqual(criticals.slice(1));
  });

  it('are dropped once they reach the age limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    service.emitNotification(walletId, warning('old'));
    vi.setSystemTime(Date.now() + 1);
    service.emitNotification(walletId, warning('recent'));
    vi.setSystemTime(Date.now() + MAX_AGE_MS - 1);
    const window = await openWindow();

    await window.joinWallet();

    expect(window.titles()).toEqual(['recent']);
  });

  it('are dropped when the execution they name was closed meanwhile, and kept when it is open or has no row', async () => {
    const [stillOpen, closed] = [await openExecution(), await openExecution()];
    service.emitRiskAlert(walletId, alert({ message: 'of an open one', positionId: stillOpen.id }));
    service.emitRiskAlert(walletId, alert({ message: 'of a closed one', positionId: closed.id }));
    service.emitRiskAlert(walletId, alert({ type: 'UNKNOWN_POSITION', level: 'warning', message: 'of a closed one, named in data', data: { executionId: closed.id } }));
    service.emitRiskAlert(walletId, alert({ message: 'of one without a row', positionId: 'no-row' }));
    await closeExecution(closed.id);
    const window = await openWindow();

    await window.joinWallet();

    expect(window.titles()).toEqual(['of an open one', 'of one without a row']);
  });

  it('still tell that a position closed at a loss', async () => {
    const execution = await openExecution();
    await closeExecution(execution.id);
    service.emitTradeNotification(walletId, tradeNotice({ title: 'closed at a loss' }, execution.id));
    const window = await openWindow();

    await window.joinPositions();

    expect(window.titles()).toEqual(['closed at a loss']);
  });

  it.each([
    alert({ type: 'LIQUIDATION_RISK', level: 'critical' }),
    alert({ type: 'UNPROTECTED_POSITION', level: 'danger' }),
    alert({ type: 'ORPHAN_ORDERS', level: 'warning' }),
    alert({ type: 'ORDER_MISMATCH', level: 'warning' }),
    alert({ type: 'MAX_DRAWDOWN', level: 'critical' }),
    alert({ type: 'TRAILING_ACTIVATED', level: 'info' }),
  ])('leave out $type of level $level, which is raised again or only informs', async (raised) => {
    service.emitRiskAlert(walletId, raised);
    const window = await openWindow();

    await window.joinWallet();

    expect(window.events()).toEqual([]);
  });

  it.each([
    alert({ type: 'ENTRY_PROTECTION_FAILED', level: 'warning' }),
    alert({ type: 'ORDER_REJECTED', level: 'critical' }),
    alert({ type: 'UNPROTECTED_POSITION', level: 'critical' }),
    alert({ type: 'UNKNOWN_POSITION', level: 'warning' }),
  ])('include $type of level $level, which is raised once', async (raised) => {
    service.emitRiskAlert(walletId, raised);
    const window = await openWindow();

    await window.joinWallet();

    expect(window.events()).toEqual(['risk:alert']);
  });

  it('wait for the next window when the one that joined left before they could be sent', async () => {
    const execution = await openExecution();
    service.emitRiskAlert(walletId, alert({ message: 'kept', positionId: execution.id }));
    const leftAlready = { connected: false, emit: vi.fn() };
    await service.deliverKeptNotices(walletId, ROOMS.wallet(walletId), leftAlready as never);
    const window = await openWindow();

    await window.joinWallet();

    expect(leftAlready.emit).not.toHaveBeenCalled();
    expect(window.titles()).toEqual(['kept']);
  });
});
