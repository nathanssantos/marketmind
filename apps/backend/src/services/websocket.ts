import type { MarketType } from '@marketmind/types';
import { binanceFuturesKlineStreamService, binanceKlineStreamService } from './binance-kline-stream';
import type { BinanceKlineStreamBase } from './binance-kline-stream-base';
import type { IncomingMessage, Server as HTTPServer } from 'http';
import { and, eq, inArray } from 'drizzle-orm';
import { Server as SocketIOServer, type Socket as IOSocket } from 'socket.io';
import {
  ACTIVE_TRADE_STATUSES,
  CLIENT_TO_SERVER_EVENTS,
  RISK_ALERT_LEVELS,
  RISK_ALERT_TYPES,
  ROOMS,
  ROOM_PREFIXES,
  SERVER_TO_CLIENT_EVENTS,
  type AppNotificationPayload,
  type AutoTradingLogEntryPayload,
  type BackfillProgressPayload,
  type BacktestCompletePayload,
  type BacktestFailedPayload,
  type BacktestProgressPayload,
  type ClientToServerEvents,
  type DailyLossLimitPayload,
  type KlineSubscribePayload,
  type KlineUpdatePayload,
  type LiquidationWarningPayload,
  type PositionClosedPayload,
  type RiskAlertPayload,
  type RiskAlertType,
  type ServerToClientEvents,
  type SetupDetectedPayload,
  type SignalSuggestionPayload,
  type StreamHealthPayload,
  type StreamReconnectedPayload,
  type TradeNotificationPayload,
} from '@marketmind/types';
import { TIME_MS } from '../constants';
import { db } from '../db';
import { sessions, tradeExecutions, wallets } from '../db/schema';
import { serializeError } from '../utils/errors';
import { runAt } from '../utils/run-at';
import { readSessionCookie } from '../utils/session-cookie';
import { validateSession } from './auth';
import { binancePriceStreamService } from './binance-price-stream';
import { binanceAggTradeStreamService } from './binance-agg-trade-stream';
import { binanceBookTickerStreamService } from './binance-book-ticker-stream';
import { binanceMarkPriceStreamService } from './binance-mark-price-stream';
import { binanceDepthStreamService } from './binance-depth-stream';
import { logger } from './logger';
import type { AggTrade, BookTickerUpdate, DepthUpdate, LiquidityHeatmapBucket, MarkPriceUpdate, ScalpingMetrics, ScalpingSignal } from '@marketmind/types';

let _getCustomSymbolService: (() => { isCustomSymbolSync: (s: string) => boolean } | null) | null = null;
let _importPromise: Promise<void> | null = null;

const ensureCustomSymbolImport = (): void => {
  if (_importPromise) return;
  _importPromise = import('./custom-symbol-service').then(mod => {
    _getCustomSymbolService = mod.getCustomSymbolService;
  });
};

const isCustomSymbol = (symbol: string): boolean => {
  if (!_getCustomSymbolService) return false;
  return _getCustomSymbolService()?.isCustomSymbolSync(symbol) ?? false;
};

interface SocketSession {
  id: string;
  userId: string;
  expiresAt: Date;
}

export interface SocketData {
  session?: SocketSession;
  privateRoomsAsked?: Set<string>;
  heldKlineStreams?: Map<string, KlineSubscribePayload>;
}

type TypedSocket = IOSocket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type TypedServer = SocketIOServer<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const NOTICES_KEPT_PER_WALLET = 20;
const NOTICE_MAX_AGE_MS = 12 * TIME_MS.HOUR;

const RISK_ALERTS_RAISED_ONCE: ReadonlySet<RiskAlertType> = new Set([
  RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
  RISK_ALERT_TYPES.ORDER_REJECTED,
  RISK_ALERT_TYPES.UNKNOWN_POSITION,
]);

type NoticeTarget = Pick<TypedSocket, 'emit'> | ReturnType<TypedServer['to']>;

interface WalletNotice {
  room: string;
  isKeptWhileNobodyListens: boolean;
  isCritical: boolean;
  openExecutionId?: string;
  sendTo: (target: NoticeTarget) => void;
}

interface KeptNotice extends WalletNotice {
  raisedAt: number;
}

const isRaisedOnce = ({ type, level }: RiskAlertPayload): boolean => {
  if (level === RISK_ALERT_LEVELS.INFO) return false;
  if (type === RISK_ALERT_TYPES.UNPROTECTED_POSITION) return level === RISK_ALERT_LEVELS.CRITICAL;
  return RISK_ALERTS_RAISED_ONCE.has(type);
};

const executionNamedBy = ({ positionId, data }: RiskAlertPayload): string | undefined => {
  if (positionId) return positionId;
  const executionId = data?.['executionId'];
  return typeof executionId === 'string' ? executionId : undefined;
};

const isRecent = ({ raisedAt }: KeptNotice): boolean => Date.now() - raisedAt < NOTICE_MAX_AGE_MS;

const withinTheLimit = (notices: KeptNotice[]): KeptNotice[] => {
  const kept = [...notices];
  while (kept.length > NOTICES_KEPT_PER_WALLET) {
    const oldestNotCritical = kept.findIndex(({ isCritical }) => !isCritical);
    kept.splice(Math.max(oldestNotCritical, 0), 1);
  }
  return kept;
};

const closedExecutionsNamedBy = async (notices: KeptNotice[]): Promise<Set<string>> => {
  const named = notices.flatMap(({ openExecutionId }) => openExecutionId ?? []);
  if (named.length === 0) return new Set();

  try {
    const rows = await db
      .select({ id: tradeExecutions.id, status: tradeExecutions.status })
      .from(tradeExecutions)
      .where(inArray(tradeExecutions.id, named));
    const activeStatuses: readonly string[] = ACTIVE_TRADE_STATUSES;
    return new Set(rows.filter(({ status }) => !activeStatuses.includes(status ?? '')).map(({ id }) => id));
  } catch (error) {
    logger.warn({ error: serializeError(error) }, 'Executions of the kept notices could not be read, all of them are delivered');
    return new Set();
  }
};

interface RoomHandler<E extends keyof ClientToServerEvents> {
  subscribe: E;
  unsubscribe: keyof ClientToServerEvents;
  room: (payload: Parameters<ClientToServerEvents[E]>[0]) => string | string[] | null;
  canJoin?: (payload: Parameters<ClientToServerEvents[E]>[0], session: SocketSession) => Promise<boolean>;
  onJoin?: (payload: Parameters<ClientToServerEvents[E]>[0], socket: TypedSocket, service: WebSocketService) => void;
  onLeave?: (payload: Parameters<ClientToServerEvents[E]>[0], socket: TypedSocket, service: WebSocketService) => void;
}

const skipCustomSymbol = (symbol: string, action: () => void): void => {
  if (!isCustomSymbol(symbol)) action();
};

const klineStreamFor = (marketType: MarketType | undefined): BinanceKlineStreamBase =>
  marketType === 'SPOT' ? binanceKlineStreamService : binanceFuturesKlineStreamService;

const klineRoomOf = ({ symbol, interval, marketType }: KlineSubscribePayload): string =>
  ROOMS.klines(symbol, interval, marketType);

const holdKlineStream = (socket: TypedSocket, target: KlineSubscribePayload): void =>
  skipCustomSymbol(target.symbol, () => {
    const held = (socket.data.heldKlineStreams ??= new Map());
    const key = klineRoomOf(target);
    if (held.has(key)) return;
    held.set(key, target);
    klineStreamFor(target.marketType).subscribe(target.symbol, target.interval);
  });

const releaseKlineStream = (socket: TypedSocket, target: KlineSubscribePayload): void => {
  if (!socket.data.heldKlineStreams?.delete(klineRoomOf(target))) return;
  klineStreamFor(target.marketType).unsubscribe(target.symbol, target.interval);
};

const releaseHeldKlineStreams = (socket: TypedSocket): void => {
  const held = Array.from(socket.data.heldKlineStreams?.values() ?? []);
  for (const target of held) releaseKlineStream(socket, target);
};

const ownsWallet = async (walletId: unknown, session: SocketSession): Promise<boolean> => {
  if (typeof walletId !== 'string') return false;
  const [owned] = await db
    .select({ id: wallets.id })
    .from(wallets)
    .innerJoin(sessions, eq(sessions.userId, wallets.userId))
    .where(and(eq(wallets.id, walletId), eq(sessions.id, session.id)))
    .limit(1);
  return owned !== undefined;
};

const ROOM_HANDLERS: Array<RoomHandler<keyof ClientToServerEvents>> = [
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeOrders,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeOrders,
    room: (walletId) => ROOMS.orders(walletId as string),
    canJoin: (walletId, session) => ownsWallet(walletId, session),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribePositions,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribePositions,
    room: (walletId) => ROOMS.positions(walletId as string),
    canJoin: (walletId, session) => ownsWallet(walletId, session),
    onJoin: (walletId, socket, svc) => void svc.deliverKeptNotices(walletId as string, ROOMS.positions(walletId as string), socket),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeWallet,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeWallet,
    room: (walletId) => ROOMS.wallet(walletId as string),
    canJoin: (walletId, session) => ownsWallet(walletId, session),
    onJoin: (walletId, socket, svc) => void svc.deliverKeptNotices(walletId as string, ROOMS.wallet(walletId as string), socket),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribePrices,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribePrices,
    room: (symbol) => ROOMS.prices(symbol as string),
    onJoin: (symbol, _, svc) => {
      skipCustomSymbol(symbol as string, () => binancePriceStreamService.subscribeSymbol(symbol as string));
      svc.emitActiveSymbolsChanged();
    },
    onLeave: (_, __, svc) => svc.emitActiveSymbolsChanged(),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribePricesBatch,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribePrices,
    room: (symbols) => Array.isArray(symbols) ? (symbols).map(ROOMS.prices) : null,
    onJoin: (symbols, _, svc) => {
      if (!Array.isArray(symbols)) return;
      for (const symbol of symbols) {
        skipCustomSymbol(symbol, () => binancePriceStreamService.subscribeSymbol(symbol));
      }
      svc.emitActiveSymbolsChanged();
    },
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeKlines,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeKlines,
    room: (data) => klineRoomOf(data as KlineSubscribePayload),
    onJoin: (data, socket) => holdKlineStream(socket, data as KlineSubscribePayload),
    onLeave: (data, socket) => releaseKlineStream(socket, data as KlineSubscribePayload),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeSetups,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeSetups,
    room: (userId) => ROOMS.user(userId as string),
    canJoin: async (userId, session) => userId === session.userId,
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeAutoTradingLogs,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeAutoTradingLogs,
    room: (walletId) => ROOMS.autoTradingLogs(walletId as string),
    canJoin: (walletId, session) => ownsWallet(walletId, session),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeBookTicker,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeBookTicker,
    room: (symbol) => ROOMS.bookTicker(symbol as string),
    onJoin: (symbol) => skipCustomSymbol(symbol as string, () => binanceBookTickerStreamService.subscribe(symbol as string)),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeMarkPrice,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeMarkPrice,
    room: (symbol) => ROOMS.markPrice(symbol as string),
    onJoin: (symbol) => skipCustomSymbol(symbol as string, () => binanceMarkPriceStreamService.subscribe(symbol as string)),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeAggTrades,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeAggTrades,
    room: (symbol) => ROOMS.aggTrades(symbol as string),
    onJoin: (symbol) => skipCustomSymbol(symbol as string, () => binanceAggTradeStreamService.subscribe(symbol as string)),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeDepth,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeDepth,
    room: (symbol) => ROOMS.depth(symbol as string),
    onJoin: (symbol) => skipCustomSymbol(symbol as string, () => binanceDepthStreamService.subscribe(symbol as string)),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeLiquidityHeatmap,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeLiquidityHeatmap,
    room: (symbol) => ROOMS.liquidityHeatmap(symbol as string),
    onJoin: (symbol, socket, svc) => void svc.sendLiquidityHeatmapSnapshot(socket, symbol as string),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeScalpingMetrics,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeScalpingMetrics,
    room: (symbol) => ROOMS.scalpingMetrics(symbol as string),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeScalpingSignals,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeScalpingSignals,
    room: (walletId) => ROOMS.scalpingSignals(walletId as string),
    canJoin: (walletId, session) => ownsWallet(walletId, session),
  },
];

export class WebSocketService {
  private io: TypedServer;
  private keptNotices = new Map<string, KeptNotice[]>();
  private sessionOfRequest = new WeakMap<IncomingMessage, SocketSession>();

  constructor(httpServer: HTTPServer) {
    this.io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
      cors: {
        origin: (origin, callback) => {
          if (!origin) {
            callback(null, true);
            return;
          }

          const isDev = process.env['NODE_ENV'] === 'development';
          if (isDev) {
            const isLocalhost = /^http:\/\/localhost:\d+$/.test(origin);
            callback(null, isLocalhost);
          } else {
            const allowedOrigin = process.env['CORS_ORIGIN'] ?? 'http://localhost:5173';
            callback(null, origin === allowedOrigin);
          }
        },
        credentials: true,
      },
      transports: ['websocket', 'polling'],
      allowRequest: (request, answer) => void this.checkSession(request, answer),
    });

    this.setupMiddleware();
    this.setupEventHandlers();
  }

  private setupMiddleware(): void {
    this.io.use((socket, next) => {
      const session = this.sessionOfRequest.get(socket.request);
      if (!session || session.expiresAt.getTime() <= Date.now()) {
        next(new Error('Not authenticated'));
        return;
      }
      socket.data.session = session;
      next();
    });
  }

  private async checkSession(
    request: IncomingMessage,
    answer: (refusal: string | null | undefined, isAllowed: boolean) => void,
  ): Promise<void> {
    try {
      const sessionId = readSessionCookie(request.headers.cookie);
      const found = sessionId ? await validateSession(sessionId) : null;
      if (found) this.sessionOfRequest.set(request, { id: found.session.id, userId: found.user.id, expiresAt: found.session.expiresAt });
      answer(null, true);
    } catch (error) {
      logger.warn({ error: serializeError(error) }, 'Session of a socket could not be checked, the client tries again');
      answer('Session could not be checked', false);
    }
  }

  public closeSession(sessionId: string): void {
    this.closeSocketsWhere((session) => session.id === sessionId);
  }

  public closeSessionsOfUser(userId: string, { exceptSessionId }: { exceptSessionId?: string } = {}): void {
    this.closeSocketsWhere((session) => session.userId === userId && session.id !== exceptSessionId);
  }

  private closeSocketsWhere(isEnded: (session: SocketSession) => boolean): void {
    for (const socket of this.io.sockets.sockets.values()) {
      if (socket.data.session && isEnded(socket.data.session)) socket.disconnect(true);
    }
  }

  private setupEventHandlers(): void {
    this.io.on('connection', (socket) => {
      for (const handler of ROOM_HANDLERS) {
        this.registerRoomHandler(socket, handler);
      }
      socket.on('disconnect', () => releaseHeldKlineStreams(socket));
      if (socket.data.session) socket.on('disconnect', runAt(socket.data.session.expiresAt, () => socket.disconnect(true)));
    });
  }

  private registerRoomHandler<E extends keyof ClientToServerEvents>(
    socket: TypedSocket,
    handler: RoomHandler<E>,
  ): void {
    type Payload = Parameters<ClientToServerEvents[E]>[0];
    const asked = (socket.data.privateRoomsAsked ??= new Set());
    const join = (payload: Payload, rooms: string[]): void => {
      for (const r of rooms) {
        if (!socket.rooms.has(r)) void socket.join(r);
      }
      handler.onJoin?.(payload, socket, this);
    };
    const joinIfAllowed = async (payload: Payload, rooms: string[]): Promise<void> => {
      for (const r of rooms) asked.add(r);
      const isAllowed = await this.canJoin(socket, handler, payload);
      if (!isAllowed || !socket.connected || !rooms.every((r) => asked.has(r))) return;
      join(payload, rooms);
    };
    const onSubscribe = (payload: Payload): void => {
      const room = handler.room(payload);
      if (!room) return;
      const rooms = Array.isArray(room) ? room : [room];
      if (handler.canJoin) void joinIfAllowed(payload, rooms);
      else join(payload, rooms);
    };
    const onUnsubscribe = (payload: Payload): void => {
      const room = handler.room(payload);
      if (!room) return;
      const rooms = Array.isArray(room) ? room : [room];
      for (const r of rooms) {
        asked.delete(r);
        void socket.leave(r);
      }
      handler.onLeave?.(payload, socket, this);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (socket.on as any)(handler.subscribe, onSubscribe);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (socket.on as any)(handler.unsubscribe, onUnsubscribe);
  }

  private async canJoin<E extends keyof ClientToServerEvents>(
    socket: TypedSocket,
    handler: RoomHandler<E>,
    payload: Parameters<ClientToServerEvents[E]>[0],
  ): Promise<boolean> {
    const { session } = socket.data;
    if (!session || !handler.canJoin) return false;

    try {
      const isAllowed = await handler.canJoin(payload, session);
      if (!isAllowed) logger.warn({ event: handler.subscribe, payload, userId: session.userId }, 'Socket refused in a room of another user');
      return isAllowed;
    } catch (error) {
      logger.warn({ event: handler.subscribe, error: serializeError(error) }, 'Room owner could not be checked, socket closed so that the client tries again');
      socket.conn.close();
      return false;
    }
  }

  public emitOrderUpdate(walletId: string, order: unknown): void {
    this.io.to(ROOMS.orders(walletId)).emit(SERVER_TO_CLIENT_EVENTS.orderUpdate, order);
  }

  public emitOrderCreated(walletId: string, order: unknown): void {
    this.io.to(ROOMS.orders(walletId)).emit(SERVER_TO_CLIENT_EVENTS.orderCreated, order);
  }

  public emitOrderCancelled(walletId: string, orderId: string): void {
    this.io.to(ROOMS.orders(walletId)).emit(SERVER_TO_CLIENT_EVENTS.orderCancelled, { orderId });
  }

  public emitPositionUpdate(walletId: string, position: unknown): void {
    this.io.to(ROOMS.positions(walletId)).emit(SERVER_TO_CLIENT_EVENTS.positionUpdate, position);
  }

  public emitWalletUpdate(walletId: string, wallet: object): void {
    this.io.to(ROOMS.wallet(walletId)).emit(SERVER_TO_CLIENT_EVENTS.walletUpdate, { ...wallet, walletId });
  }

  public emitPriceUpdate(symbol: string, price: number, timestamp: number): void {
    this.io.to(ROOMS.prices(symbol)).emit(SERVER_TO_CLIENT_EVENTS.priceUpdate, { symbol, price, timestamp });
  }

  public emitKlineUpdate(kline: KlineUpdatePayload): void {
    this.io.to(klineRoomOf(kline)).emit(SERVER_TO_CLIENT_EVENTS.klineUpdate, kline);
  }

  public emitStreamHealth(payload: StreamHealthPayload): void {
    this.io.to(klineRoomOf(payload)).emit(SERVER_TO_CLIENT_EVENTS.streamHealth, payload);
  }

  public emitStreamReconnected(walletId: string, payload: StreamReconnectedPayload): void {
    // Targets the wallet's positions room — matches the existing
    // position:* event scoping. Renderer's RealtimeTradingSyncContext
    // (which is per-wallet) picks it up to force-refresh state.
    this.io.to(ROOMS.positions(walletId)).emit(SERVER_TO_CLIENT_EVENTS.streamReconnected, payload);
  }

  public hasUserConnected(userId: string): boolean {
    return this.io.sockets.adapter.rooms.has(ROOMS.user(userId));
  }

  public emitSetupDetected(userId: string, data: SetupDetectedPayload): void {
    this.io.to(ROOMS.user(userId)).emit(SERVER_TO_CLIENT_EVENTS.setupDetected, data);
  }

  public emitSignalSuggestion(userId: string, suggestion: SignalSuggestionPayload): void {
    this.io.to(ROOMS.user(userId)).emit(SERVER_TO_CLIENT_EVENTS.signalSuggestion, suggestion);
  }

  public emitSessionScanResult(userId: string, sessionId: string, presetId: string, results: unknown): void {
    this.io.to(ROOMS.user(userId)).emit(SERVER_TO_CLIENT_EVENTS.sessionScanResult, { sessionId, presetId, results });
  }

  public emitRiskAlert(walletId: string, alert: RiskAlertPayload): void {
    this.sendNotice(walletId, {
      room: ROOMS.wallet(walletId),
      isKeptWhileNobodyListens: isRaisedOnce(alert),
      isCritical: alert.level === RISK_ALERT_LEVELS.CRITICAL,
      openExecutionId: executionNamedBy(alert),
      sendTo: (target) => target.emit(SERVER_TO_CLIENT_EVENTS.riskAlert, alert),
    });
  }

  public emitPositionClosed(walletId: string, data: PositionClosedPayload): void {
    this.io.to(ROOMS.positions(walletId)).emit(SERVER_TO_CLIENT_EVENTS.positionClosed, data);
  }

  public emitDailyLossLimitReached(walletId: string, data: DailyLossLimitPayload): void {
    this.io.to(ROOMS.wallet(walletId)).emit(SERVER_TO_CLIENT_EVENTS.riskDailyLossLimit, data);
  }

  public emitLiquidationWarning(walletId: string, data: LiquidationWarningPayload): void {
    this.io.to(ROOMS.wallet(walletId)).emit(SERVER_TO_CLIENT_EVENTS.riskLiquidationWarning, data);
  }

  public emitTradeNotification(walletId: string, notification: TradeNotificationPayload): void {
    const isCritical = notification.urgency === 'critical';
    this.sendNotice(walletId, {
      room: ROOMS.positions(walletId),
      isKeptWhileNobodyListens: isCritical,
      isCritical,
      openExecutionId: notification.type === 'POSITION_CLOSED' ? undefined : notification.data.executionId,
      sendTo: (target) => target.emit(SERVER_TO_CLIENT_EVENTS.tradeNotification, notification),
    });
  }

  public emitNotification(walletId: string, notification: AppNotificationPayload): void {
    const isCritical = notification.type === 'error';
    this.sendNotice(walletId, {
      room: ROOMS.wallet(walletId),
      isKeptWhileNobodyListens: isCritical || notification.type === 'warning',
      isCritical,
      sendTo: (target) => target.emit(SERVER_TO_CLIENT_EVENTS.notification, notification),
    });
  }

  private sendNotice(walletId: string, notice: WalletNotice): void {
    notice.sendTo(this.io.to(notice.room));
    if (notice.isKeptWhileNobodyListens && !this.hasListeners(notice.room)) this.keepNotices(walletId, [{ ...notice, raisedAt: Date.now() }]);
  }

  private hasListeners(room: string): boolean {
    return (this.io.sockets.adapter.rooms.get(room)?.size ?? 0) > 0;
  }

  private keepNotices(walletId: string, notices: KeptNotice[]): void {
    const recent = [...(this.keptNotices.get(walletId) ?? []), ...notices]
      .filter(isRecent)
      .sort((earlier, later) => earlier.raisedAt - later.raisedAt);
    this.keptNotices.set(walletId, withinTheLimit(recent));
  }

  private takeKeptNotices(walletId: string, room: string): KeptNotice[] {
    const kept = this.keptNotices.get(walletId) ?? [];
    const ofOtherRooms = kept.filter((notice) => notice.room !== room);
    if (ofOtherRooms.length > 0) this.keptNotices.set(walletId, ofOtherRooms);
    else this.keptNotices.delete(walletId);
    return kept.filter((notice) => notice.room === room && isRecent(notice));
  }

  public async deliverKeptNotices(walletId: string, room: string, socket: TypedSocket): Promise<void> {
    const taken = this.takeKeptNotices(walletId, room);
    if (taken.length === 0) return;

    const closedExecutions = await closedExecutionsNamedBy(taken);
    const relevant = taken.filter(({ openExecutionId }) => !openExecutionId || !closedExecutions.has(openExecutionId));

    if (!socket.connected && !this.hasListeners(room)) {
      this.keepNotices(walletId, relevant);
      return;
    }
    const target = socket.connected ? socket : this.io.to(room);
    for (const notice of relevant) notice.sendTo(target);
  }

  public emitAutoTradingLog(walletId: string, entry: AutoTradingLogEntryPayload): void {
    this.io.to(ROOMS.autoTradingLogs(walletId)).emit(SERVER_TO_CLIENT_EVENTS.autoTradingLog, entry);
  }

  public emitBookTickerUpdate(symbol: string, update: BookTickerUpdate): void {
    this.io.to(ROOMS.bookTicker(symbol)).emit(SERVER_TO_CLIENT_EVENTS.bookTickerUpdate, update);
  }

  public emitMarkPriceUpdate(symbol: string, update: MarkPriceUpdate): void {
    this.io.to(ROOMS.markPrice(symbol)).emit(SERVER_TO_CLIENT_EVENTS.markPriceUpdate, update);
  }

  public emitAggTradeUpdate(symbol: string, trade: AggTrade, isLargeTrade: boolean): void {
    this.io.to(ROOMS.aggTrades(symbol)).emit(SERVER_TO_CLIENT_EVENTS.aggTradeUpdate, { ...trade, isLargeTrade });
  }

  public emitDepthUpdate(symbol: string, update: DepthUpdate): void {
    this.io.to(ROOMS.depth(symbol)).emit(SERVER_TO_CLIENT_EVENTS.depthUpdate, update);
  }

  public emitScalpingMetrics(symbol: string, metrics: ScalpingMetrics): void {
    this.io.to(ROOMS.scalpingMetrics(symbol)).emit(SERVER_TO_CLIENT_EVENTS.scalpingMetricsUpdate, metrics);
  }

  public emitScalpingSignal(walletId: string, signal: ScalpingSignal): void {
    this.io.to(ROOMS.scalpingSignals(walletId)).emit(SERVER_TO_CLIENT_EVENTS.scalpingSignalNew, signal);
  }

  public emitLiquidityHeatmapBucket(symbol: string, bucket: LiquidityHeatmapBucket, priceBinSize: number, maxQuantity: number): void {
    this.io.to(ROOMS.liquidityHeatmap(symbol)).emit(SERVER_TO_CLIENT_EVENTS.liquidityHeatmapBucket, { symbol, bucket, priceBinSize, maxQuantity });
  }

  public async sendLiquidityHeatmapSnapshot(socket: TypedSocket, symbol: string): Promise<void> {
    try {
      const { liquidityHeatmapAggregator } = await import('./liquidity-heatmap-aggregator');
      const snapshot = await liquidityHeatmapAggregator.getSnapshot(symbol);
      if (snapshot) socket.emit(SERVER_TO_CLIENT_EVENTS.liquidityHeatmapSnapshot, snapshot);
    } catch {
      // aggregator not yet initialized
    }
  }

  public getActiveRooms(prefix: string): string[] {
    const result = new Set<string>();
    const rooms = this.io.sockets.adapter.rooms;
    for (const [roomName] of rooms) {
      if (!roomName.startsWith(prefix)) continue;
      const key = roomName.slice(prefix.length);
      if (key) result.add(key);
    }
    return Array.from(result).sort();
  }

  public getActivelyViewedSymbols(): string[] {
    return this.getActiveRooms(ROOM_PREFIXES.prices);
  }

  public emitActiveSymbolsChanged(): void {
    this.io.emit(SERVER_TO_CLIENT_EVENTS.symbolsActiveUpdated, this.getActivelyViewedSymbols());
  }

  public emitBackfillProgress(walletId: string, data: BackfillProgressPayload): void {
    this.io.to(ROOMS.wallet(walletId)).emit(SERVER_TO_CLIENT_EVENTS.backfillProgress, data);
  }

  public emitBacktestProgress(userId: string, data: BacktestProgressPayload): void {
    this.io.to(ROOMS.user(userId)).emit(SERVER_TO_CLIENT_EVENTS.backtestProgress, data);
  }

  public emitBacktestComplete(userId: string, data: BacktestCompletePayload): void {
    this.io.to(ROOMS.user(userId)).emit(SERVER_TO_CLIENT_EVENTS.backtestComplete, data);
  }

  public emitBacktestFailed(userId: string, data: BacktestFailedPayload): void {
    this.io.to(ROOMS.user(userId)).emit(SERVER_TO_CLIENT_EVENTS.backtestFailed, data);
  }

  public getIO(): TypedServer {
    return this.io;
  }
}

let websocketService: WebSocketService | null = null;

export const initializeWebSocket = (httpServer: HTTPServer): WebSocketService => {
  if (!websocketService) {
    websocketService = new WebSocketService(httpServer);
    ensureCustomSymbolImport();
  }
  return websocketService;
};

export const getWebSocketService = (): WebSocketService | null => {
  return websocketService;
};
