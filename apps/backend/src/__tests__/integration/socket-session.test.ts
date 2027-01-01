import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import fastifyCookie from '@fastify/cookie';
import { CLIENT_TO_SERVER_EVENTS } from '@marketmind/types';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { eq } from 'drizzle-orm';
import Fastify from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessions, type User } from '../../db/schema';
import { authRouter } from '../../routers/auth';
import * as auth from '../../services/account/auth';
import type { WebSocketService } from '../../services/websocket';
import { ROOM_HANDLERS } from '../../services/websocket-rooms';
import { initializeWebSocket } from '../../services/websocket';
import { router } from '../../trpc';
import { createContext } from '../../trpc/context';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestSession, createTestUser, createTestWallet } from '../helpers/test-fixtures';

const FIRST_PAUSE_MS = 20;
const LONGEST_PAUSE_MS = 160;
const NOT_AUTHENTICATED = 'Not authenticated';
const NEW_PASSWORD = 'Another456!@#';
const DATABASE_DOWN = new Error('connect ECONNREFUSED');

const expiries = vi.hoisted((): Array<{ deadline: Date; reach: () => void; cancel: () => void }> => []);

vi.mock('../../utils/run-at', () => ({
  runAt: (deadline: Date, reach: () => void) => {
    const cancel = vi.fn();
    expiries.push({ deadline, reach, cancel });
    return cancel;
  },
}));

interface AppWindow {
  socket: Socket;
  received: string[];
  ends: string[];
  attempts: number[];
  pausesMs: number[];
  watch: (event: string, id: string) => void;
}

interface Account {
  user: User;
  password: string;
  session: typeof sessions.$inferSelect;
  walletId: string;
}

describe('the session behind a socket', () => {
  let server: Server;
  let service: WebSocketService;
  let windows: AppWindow[];
  let owner: Account;
  let stranger: Account;

  beforeAll(async () => {
    await setupTestDatabase();
    server = createServer();
    service = initializeWebSocket(server, ROOM_HANDLERS);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  });

  afterAll(async () => {
    await service.getIO().close();
    await teardownTestDatabase();
  });

  const newAccount = async (): Promise<Account> => {
    const { user, password, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id });
    return { user, password, session, walletId: wallet.id };
  };

  beforeEach(async () => {
    await cleanupTables();
    owner = await newAccount();
    stranger = await newAccount();
    windows = [];
    expiries.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const { socket } of windows) socket.disconnect();
  });

  const openWindow = (cookie: string | undefined): AppWindow => {
    const socket = io(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnectionDelay: FIRST_PAUSE_MS,
      reconnectionDelayMax: LONGEST_PAUSE_MS,
      randomizationFactor: 0,
      extraHeaders: cookie ? { cookie } : {},
    });
    const rooms: Array<[string, string]> = [];
    const window: AppWindow = {
      socket,
      received: [],
      ends: [],
      attempts: [],
      pausesMs: [],
      watch: (event, id) => {
        rooms.push([event, id]);
        if (socket.connected) socket.emit(event, id);
      },
    };
    const { backoff } = socket.io as unknown as { backoff: { duration: () => number } };
    const nextPause = backoff.duration.bind(backoff);
    backoff.duration = () => {
      const pauseMs = nextPause();
      window.pausesMs.push(pauseMs);
      return pauseMs;
    };
    socket.on('connect', () => rooms.forEach(([event, id]) => socket.emit(event, id)));
    socket.on('connect_error', (error) => window.ends.push(error.message));
    socket.on('disconnect', (reason) => window.ends.push(reason));
    socket.onAny((event: string) => window.received.push(event));
    socket.io.on('reconnect_attempt', (attempt) => window.attempts.push(attempt));
    windows.push(window);
    return window;
  };

  const cookieOf = ({ id }: { id: string }): string => `theme=dark; session=${id}`;
  const until = (check: () => boolean): Promise<void> => vi.waitFor(() => expect(check()).toBe(true), { interval: 5, timeout: 10_000 });
  const connected = ({ socket }: AppWindow): Promise<void> => until(() => socket.connected);
  const membersOf = (room: string): number => service.getIO().sockets.adapter.rooms.get(room)?.size ?? 0;

  const openSignedIn = async (account: Account): Promise<AppWindow> => {
    const window = openWindow(cookieOf(account.session));
    await connected(window);
    return window;
  };

  const emitToEveryPrivateRoomOf = ({ walletId, user }: Account): void => {
    service.emitOrderUpdate(walletId, { orderId: walletId });
    service.emitPositionUpdate(walletId, { id: walletId });
    service.emitWalletUpdate(walletId, {});
    service.emitSetupDetected(user.id, {} as never);
  };

  const PRIVATE_ROOMS = [
    CLIENT_TO_SERVER_EVENTS.subscribeOrders,
    CLIENT_TO_SERVER_EVENTS.subscribePositions,
    CLIENT_TO_SERVER_EVENTS.subscribeWallet,
    CLIENT_TO_SERVER_EVENTS.subscribeAutoTradingLogs,
    CLIENT_TO_SERVER_EVENTS.subscribeSetups,
  ];

  const idFor = (event: string, { walletId, user }: Account): string => (event === CLIENT_TO_SERVER_EVENTS.subscribeSetups ? user.id : walletId);

  describe('in the handshake', () => {
    it.each([
      ['no cookie', async () => undefined],
      ['an unknown session', async () => 'session=unknown'],
      ['an expired session', async () => {
        await getTestDatabase().update(sessions).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(sessions.id, owner.session.id));
        return cookieOf(owner.session);
      }],
    ])('refuses %s, and the client does not try again by itself', async (_, cookieOfCase) => {
      const window = openWindow(await cookieOfCase());

      await until(() => window.ends.length > 0);

      expect(window.ends).toEqual([NOT_AUTHENTICATED]);
      expect(window.socket.active).toBe(false);
      expect(window.attempts).toEqual([]);
    });

    it('waits longer and longer while the session cannot be checked, then brings live data back alone', async () => {
      const check = vi.spyOn(auth, 'validateSession').mockRejectedValue(DATABASE_DOWN);
      const window = openWindow(cookieOf(owner.session));
      window.watch(CLIENT_TO_SERVER_EVENTS.subscribeWallet, owner.walletId);
      await until(() => window.attempts.length >= 4);
      expect(window.pausesMs.slice(0, 4)).toEqual([FIRST_PAUSE_MS, 40, 80, LONGEST_PAUSE_MS]);

      check.mockRestore();
      await connected(window);
      await until(() => membersOf(`wallet:${owner.walletId}`) === 1);
      service.emitWalletUpdate(owner.walletId, {});

      await until(() => window.received.includes('wallet:update'));
    });
  });

  describe('in a private room', () => {
    it.each(PRIVATE_ROOMS)('lets the owner in and keeps another user out of %s', async (event) => {
      const [own, foreign] = [await openSignedIn(owner), await openSignedIn(stranger)];

      foreign.watch(event, idFor(event, owner));
      foreign.watch(event, idFor(event, stranger));
      own.watch(event, idFor(event, owner));
      const roomsWithSomeone = (): string[] => [...service.getIO().sockets.adapter.rooms.keys()].filter((room) => room.endsWith(`:${idFor(event, owner)}`) || room.endsWith(`:${idFor(event, stranger)}`));
      await until(() => roomsWithSomeone().length === 2);

      const ownersRoom = roomsWithSomeone().find((room) => room.endsWith(`:${idFor(event, owner)}`));
      expect([...(service.getIO().sockets.adapter.rooms.get(ownersRoom ?? '') ?? [])]).toEqual([own.socket.id]);
    });

    it('delivers to a stranger nothing of the owner, and keeps the notices for the owner', async () => {
      service.emitNotification(owner.walletId, { type: 'warning', title: 'kept', message: 'kept' });
      const foreign = await openSignedIn(stranger);
      for (const event of PRIVATE_ROOMS) foreign.watch(event, idFor(event, owner));
      foreign.watch(CLIENT_TO_SERVER_EVENTS.subscribeWallet, stranger.walletId);
      await until(() => membersOf(`wallet:${stranger.walletId}`) === 1);
      emitToEveryPrivateRoomOf(owner);

      const own = await openSignedIn(owner);
      own.watch(CLIENT_TO_SERVER_EVENTS.subscribeWallet, owner.walletId);
      await until(() => own.received.length > 0);
      service.emitWalletUpdate(stranger.walletId, {});
      await until(() => foreign.received.length > 0);

      expect(own.received).toEqual(['notification']);
      expect(foreign.received).toEqual(['wallet:update']);
    });

    it('is not joined when the window left while the owner was being checked', async () => {
      const window = await openSignedIn(owner);

      window.socket.emit(CLIENT_TO_SERVER_EVENTS.subscribeWallet, owner.walletId);
      window.socket.emit(CLIENT_TO_SERVER_EVENTS.unsubscribeWallet, owner.walletId);
      window.watch(CLIENT_TO_SERVER_EVENTS.subscribePositions, owner.walletId);
      await until(() => membersOf(`positions:${owner.walletId}`) === 1);

      expect(membersOf(`wallet:${owner.walletId}`)).toBe(0);
    });

    it('is asked for again by the client when the owner could not be checked', async () => {
      const window = await openSignedIn(owner);
      vi.spyOn(getTestDatabase(), 'select').mockImplementationOnce(() => { throw DATABASE_DOWN; });
      service.emitNotification(owner.walletId, { type: 'warning', title: 'kept', message: 'kept' });

      window.watch(CLIENT_TO_SERVER_EVENTS.subscribeWallet, owner.walletId);
      await until(() => window.received.includes('notification'));

      expect(window.ends).toEqual(['transport close']);
      expect(window.received).toEqual(['notification']);
    });
  });

  describe('when it ends with windows open', () => {
    const CLOSED_BY_THE_SERVER = ['io server disconnect'];

    const threeWindows = async () => {
      const otherSession = await createTestSession({ userId: owner.user.id });
      const current = await openSignedIn(owner);
      const other = await openSignedIn({ ...owner, session: otherSession });
      const foreign = await openSignedIn(stranger);
      return { otherSession, current, other, foreign, caller: createAuthenticatedCaller(owner.user, owner.session) };
    };

    it('closes the windows of a session that logged out, and only those', async () => {
      const { current, other, foreign, caller } = await threeWindows();

      await caller.auth.logout();

      await until(() => !current.socket.connected);
      expect(current.ends).toEqual(CLOSED_BY_THE_SERVER);
      expect([other.socket.connected, foreign.socket.connected]).toEqual([true, true]);
    });

    it('closes the windows of a revoked session, and only those', async () => {
      const { otherSession, current, other, foreign, caller } = await threeWindows();
      await caller.auth.revokeSession({ sessionId: stranger.session.id });

      await caller.auth.revokeSession({ sessionId: otherSession.id });

      await until(() => !other.socket.connected);
      expect([current.socket.connected, foreign.socket.connected]).toEqual([true, true]);
    });

    it('keeps the current window when all the other sessions are revoked', async () => {
      const { current, other, foreign, caller } = await threeWindows();

      await caller.auth.revokeAllOtherSessions();

      await until(() => !other.socket.connected);
      expect([current.socket.connected, foreign.socket.connected]).toEqual([true, true]);
    });

    const signedInSessions = (): string[] => [...service.getIO().sockets.sockets.values()].map((socket) => String(socket.data.session?.id)).sort();
    const sessionsOf = async ({ user }: Account): Promise<string[]> =>
      (await getTestDatabase().select().from(sessions).where(eq(sessions.userId, user.id))).map(({ id }) => id);

    it('keeps only the window that changed the password, and the windows of other users', async () => {
      const { current, other, foreign, caller } = await threeWindows();

      await caller.auth.changePassword({ currentPassword: owner.password, newPassword: NEW_PASSWORD });

      expect(signedInSessions()).toEqual([owner.session.id, stranger.session.id].sort());
      await until(() => !other.socket.connected);
      expect([current.socket.connected, foreign.socket.connected]).toEqual([true, true]);
      expect(await sessionsOf(owner)).toEqual([owner.session.id]);
    });

    it('closes every window of the user whose password was reset, and only those', async () => {
      const { current, other, foreign, caller } = await threeWindows();
      const token = await auth.createPasswordResetToken(owner.user.id);

      await caller.auth.resetPassword({ token, password: NEW_PASSWORD });

      expect(signedInSessions()).toEqual([stranger.session.id]);
      await until(() => !current.socket.connected && !other.socket.connected);
      expect(foreign.socket.connected).toBe(true);
      expect(await sessionsOf(owner)).toEqual([]);
    });

    it('closes the window at the end of the session', async () => {
      const ending = await openSignedIn(owner);
      const foreign = await openSignedIn(stranger);
      const [expiry] = expiries;
      expect(expiry?.deadline).toEqual(owner.session.expiresAt);

      expiry?.reach();
      await until(() => !ending.socket.connected);

      expect(ending.ends).toEqual(CLOSED_BY_THE_SERVER);
      expect(expiry?.cancel).toHaveBeenCalled();
      expect(foreign.socket.connected).toBe(true);
    });

    it('lets the same socket object back in with the cookie of a new login', async () => {
      const { current, caller } = await threeWindows();
      current.watch(CLIENT_TO_SERVER_EVENTS.subscribeWallet, owner.walletId);
      await until(() => membersOf(`wallet:${owner.walletId}`) === 1);
      await caller.auth.logout();
      await until(() => !current.socket.connected);
      const newSession = await createTestSession({ userId: owner.user.id });

      current.socket.io.opts.extraHeaders = { cookie: cookieOf(newSession) };
      current.socket.connect();

      await until(() => membersOf(`wallet:${owner.walletId}`) === 1);
      expect(current.socket.connected).toBe(true);
    });
  });

  it('opens the socket with the cookie that the login route answered', async () => {
    const http = Fastify();
    await http.register(fastifyCookie);
    await http.register(fastifyTRPCPlugin, { prefix: '/trpc', trpcOptions: { router: router({ auth: authRouter }), createContext } });
    const { user, password } = await createTestUser();
    const wallet = await createTestWallet({ userId: user.id });

    const answer = await http.inject({ method: 'POST', url: '/trpc/auth.login', payload: { email: user.email, password } });
    await http.close();
    const [cookie] = String(answer.headers['set-cookie']).split(';');
    const window = openWindow(cookie);
    window.watch(CLIENT_TO_SERVER_EVENTS.subscribeWallet, wallet.id);
    await until(() => membersOf(`wallet:${wallet.id}`) === 1);

    expect(cookie).toMatch(/^session=.+/);
    expect(window.ends).toEqual([]);
  });

  it('is asked for its rooms again after the connection drops', async () => {
    const window = await openSignedIn(owner);
    window.watch(CLIENT_TO_SERVER_EVENTS.subscribeWallet, owner.walletId);
    await until(() => membersOf(`wallet:${owner.walletId}`) === 1);

    for (const socket of service.getIO().sockets.sockets.values()) socket.conn.close();
    await until(() => window.ends.length === 1);
    await until(() => membersOf(`wallet:${owner.walletId}`) === 1);
    service.emitWalletUpdate(owner.walletId, {});

    await until(() => window.received.includes('wallet:update'));
    expect(membersOf(`wallet:${owner.walletId}`)).toBe(1);
  });
});
