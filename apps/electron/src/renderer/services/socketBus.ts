import { io, type Socket } from 'socket.io-client';
import {
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@marketmind/types';
import { BACKEND_URL } from '@shared/constants/api';
import { IS_E2E_BYPASS_AUTH } from '@shared/constants';
import { useConnectionStore } from '../store/connectionStore';
import { exposeSocketForE2E } from '../utils/e2eBridge';
import { perfMonitor } from '../utils/canvas/perfMonitor';

type ServerEvent = keyof ServerToClientEvents;
type ClientEvent = keyof ClientToServerEvents;

type ServerHandler<E extends ServerEvent> = ServerToClientEvents[E];

interface RoomEntry {
  count: number;
  resubscribe: () => void;
  unsubscribe: () => void;
}

const RAF_BATCHED_EVENTS: ReadonlySet<ServerEvent> = new Set<ServerEvent>([
  'price:update',
  'kline:update',
  'aggTrade:update',
  'depth:update',
  'bookTicker:update',
  'orderFlowMetrics:update',
]);

const RETRY_AFTER_REFUSAL_MS = 30_000;
const FIRST_RECONNECT_DELAY_MS = 1000;
const LONGEST_RECONNECT_DELAY_MS = 5000;
const CONNECT_TIMEOUT_MS = 10_000;

type AnyHandler = (...args: unknown[]) => void;

class SocketBus {
  private socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
  private retryAfterRefusal: ReturnType<typeof setTimeout> | null = null;
  private rooms = new Map<string, RoomEntry>();
  private listeners = new Map<ServerEvent, Set<AnyHandler>>();
  private installedDispatchers = new Set<ServerEvent>();
  private rafScheduled = new Set<ServerEvent>();
  private latestRafPayload = new Map<string, unknown>();

  private ensureSocket(): Socket<ServerToClientEvents, ClientToServerEvents> {
    if (this.socket) return this.socket;
    this.socket = io(BACKEND_URL, {
      autoConnect: !IS_E2E_BYPASS_AUTH,
      reconnection: !IS_E2E_BYPASS_AUTH,
      reconnectionDelay: FIRST_RECONNECT_DELAY_MS,
      reconnectionDelayMax: LONGEST_RECONNECT_DELAY_MS,
      reconnectionAttempts: Infinity,
      transports: ['websocket'],
      timeout: CONNECT_TIMEOUT_MS,
    });

    this.socket.on('connect', () => {
      this.cancelRetryAfterRefusal();
      useConnectionStore.getState().setWsConnected(true);
      for (const entry of this.rooms.values()) entry.resubscribe();
    });
    this.socket.on('disconnect', () => this.handleConnectionLost());
    this.socket.on('connect_error', () => this.handleConnectionLost());
    exposeSocketForE2E(this.socket, this);
    return this.socket;
  }

  private handleConnectionLost(): void {
    useConnectionStore.getState().setWsConnected(false);
    if (!this.socket || this.socket.active || this.retryAfterRefusal) return;
    this.retryAfterRefusal = setTimeout(() => {
      this.retryAfterRefusal = null;
      this.socket?.connect();
    }, RETRY_AFTER_REFUSAL_MS);
  }

  private cancelRetryAfterRefusal(): void {
    if (this.retryAfterRefusal) clearTimeout(this.retryAfterRefusal);
    this.retryAfterRefusal = null;
  }

  private maybeTeardown(): void {
    if (this.socket && this.rooms.size === 0 && this.listeners.size === 0) {
      this.cancelRetryAfterRefusal();
      const { socket } = this;
      this.socket = null;
      socket.disconnect();
      this.installedDispatchers.clear();
      useConnectionStore.getState().setWsConnected(false);
      exposeSocketForE2E(null, this);
    }
  }

  private dispatch<E extends ServerEvent>(event: E, payload: Parameters<ServerHandler<E>>[0]): void {
    const handlers = this.listeners.get(event);
    if (!handlers || handlers.size === 0) return;
    perfMonitor.recordSocketDispatch(event, handlers.size);
    for (const h of handlers) {
      try {
        (h as ServerHandler<E>)(payload as never);
      } catch (err) {
        console.error(`[SocketBus] handler for ${event} threw`, err);
      }
    }
  }

  private flushRafEvent(event: ServerEvent): void {
    this.rafScheduled.delete(event);
    const prefix = `${event}:`;
    const keys: string[] = [];
    for (const key of this.latestRafPayload.keys()) {
      if (key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      const payload = this.latestRafPayload.get(key);
      this.latestRafPayload.delete(key);
      if (payload !== undefined) this.dispatch(event, payload);
    }
  }

  private rafKey(event: ServerEvent, payload: unknown): string {
    if (payload && typeof payload === 'object') {
      const p = payload as { symbol?: string; interval?: string; marketType?: string };
      if (p.symbol && p.interval) {
        const marketSuffix = p.marketType ? `:${p.marketType}` : '';
        return `${event}:${p.symbol}:${p.interval}${marketSuffix}`;
      }
      if (p.symbol) return `${event}:${p.symbol}`;
    }
    return `${event}:__bare__`;
  }

  private installDispatcher(event: ServerEvent): void {
    if (this.installedDispatchers.has(event)) return;
    this.installedDispatchers.add(event);
    const sock = this.ensureSocket();
    const onPayload: AnyHandler = RAF_BATCHED_EVENTS.has(event)
      ? (payload) => this.queueForNextFrame(event, payload)
      : (payload) => this.dispatch(event, payload as never);
    sock.on(event, onPayload as never);
  }

  private queueForNextFrame(event: ServerEvent, payload: unknown): void {
    this.latestRafPayload.set(this.rafKey(event, payload), payload);
    if (this.rafScheduled.has(event)) return;
    this.rafScheduled.add(event);
    requestAnimationFrame(() => this.flushRafEvent(event));
  }

  on<E extends ServerEvent>(event: E, handler: ServerHandler<E>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
      this.installDispatcher(event);
    }
    set.add(handler as AnyHandler);
    return () => {
      const s = this.listeners.get(event);
      if (!s) return;
      s.delete(handler as AnyHandler);
      if (s.size === 0) {
        this.listeners.delete(event);
        this.maybeTeardown();
      }
    };
  }

  emit<E extends ClientEvent>(event: E, ...args: Parameters<ClientToServerEvents[E]>): void {
    this.ensureSocket().emit(event, ...args);
  }

  subscribeRoom(args: {
    dedupKey: string;
    subscribe: () => void;
    unsubscribe: () => void;
  }): () => void {
    const { dedupKey, subscribe, unsubscribe } = args;
    let entry = this.rooms.get(dedupKey);
    if (!entry) {
      this.ensureSocket();
      entry = {
        count: 0,
        resubscribe: subscribe,
        unsubscribe,
      };
      this.rooms.set(dedupKey, entry);
      if (this.socket?.connected) subscribe();
    }
    entry.count += 1;

    return () => {
      const e = this.rooms.get(dedupKey);
      if (!e) return;
      e.count -= 1;
      if (e.count <= 0) {
        if (this.socket?.connected) this.unsubscribeRoom(dedupKey, e);
        this.rooms.delete(dedupKey);
        this.maybeTeardown();
      }
    };
  }

  private unsubscribeRoom(dedupKey: string, room: RoomEntry): void {
    try {
      room.unsubscribe();
    } catch (error) {
      console.warn(`[SocketBus] could not leave room ${dedupKey}`, error);
    }
  }

  isConnected(): boolean {
    return this.socket?.connected ?? false;
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  getBusListenerCount(event: ServerEvent): number {
    return this.listeners.get(event)?.size ?? 0;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }
}

export const socketBus = new SocketBus();

