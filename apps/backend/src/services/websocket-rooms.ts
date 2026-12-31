import {
  CLIENT_TO_SERVER_EVENTS,
  ROOMS,
  SERVER_TO_CLIENT_EVENTS,
  type ClientToServerEvents,
  type KlineSubscribePayload,
  type MarketType,
} from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { sessions, wallets } from '../db/schema';
import { binanceAggTradeStreamService } from './binance/binance-agg-trade-stream';
import { binanceBookTickerStreamService } from './binance/binance-book-ticker-stream';
import { binanceDepthStreamService } from './binance/binance-depth-stream';
import { binanceFuturesKlineStreamService, binanceKlineStreamService } from './binance/binance-kline-stream';
import type { BinanceKlineStreamBase } from './binance/binance-kline-stream-base';
import { binanceMarkPriceStreamService } from './binance/binance-mark-price-stream';
import { binancePriceStreamService } from './binance/binance-price-stream';
import { isCustomSymbol } from './custom-symbols/custom-symbol-registry';
import { liquidityHeatmapAggregator } from './market-data/liquidity-heatmap-aggregator';
import { orderFlowService } from './order-flow/order-flow-service';
import { klineRoomOf, type RoomHandler, type SocketSession, type TypedSocket } from './websocket';

const skipCustomSymbol = (symbol: string, action: () => void): void => {
  if (!isCustomSymbol(symbol)) action();
};

const klineStreamFor = (marketType: MarketType | undefined): BinanceKlineStreamBase =>
  marketType === 'SPOT' ? binanceKlineStreamService : binanceFuturesKlineStreamService;

const releaseKlineStream = (socket: TypedSocket, target: KlineSubscribePayload): void => {
  if (!socket.data.heldKlineStreams?.delete(klineRoomOf(target))) return;
  klineStreamFor(target.marketType).unsubscribe(target.symbol, target.interval);
};

const releaseHeldKlineStreams = (socket: TypedSocket): void => {
  const held = Array.from(socket.data.heldKlineStreams?.values() ?? []);
  for (const target of held) releaseKlineStream(socket, target);
};

const heldKlineStreamsOf = (socket: TypedSocket): Map<string, KlineSubscribePayload> => {
  if (socket.data.heldKlineStreams) return socket.data.heldKlineStreams;
  const held = new Map<string, KlineSubscribePayload>();
  socket.data.heldKlineStreams = held;
  socket.on('disconnect', () => releaseHeldKlineStreams(socket));
  return held;
};

const holdKlineStream = (socket: TypedSocket, target: KlineSubscribePayload): void =>
  skipCustomSymbol(target.symbol, () => {
    const held = heldKlineStreamsOf(socket);
    const key = klineRoomOf(target);
    if (held.has(key)) return;
    held.set(key, target);
    klineStreamFor(target.marketType).subscribe(target.symbol, target.interval);
  });

const sendLiquidityHeatmapSnapshot = async (socket: TypedSocket, symbol: string): Promise<void> => {
  const snapshot = await liquidityHeatmapAggregator.getSnapshot(symbol);
  if (snapshot) socket.emit(SERVER_TO_CLIENT_EVENTS.liquidityHeatmapSnapshot, snapshot);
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

export const ROOM_HANDLERS: RoomHandler<keyof ClientToServerEvents>[] = [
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
    onJoin: (symbol, socket) => void sendLiquidityHeatmapSnapshot(socket, symbol as string),
  },
  {
    subscribe: CLIENT_TO_SERVER_EVENTS.subscribeOrderFlowMetrics,
    unsubscribe: CLIENT_TO_SERVER_EVENTS.unsubscribeOrderFlowMetrics,
    room: (symbol) => ROOMS.orderFlowMetrics(symbol as string),
    onJoin: (symbol) => skipCustomSymbol(symbol as string, () => orderFlowService.watch(symbol as string)),
  },
];
