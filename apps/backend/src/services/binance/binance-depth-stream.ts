import type { USDMClient } from 'binance';
import type { DepthLevel, DepthUpdate } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { BinanceWebSocketStreamBase } from './binance-ws-stream-base';

const SNAPSHOT_RETRY_MS = 2_000;
const SNAPSHOT_LEVELS = 1_000;

type DepthObserver = (update: DepthUpdate) => void;
type PriceLevels = [string | number, string | number][];

interface BookChange {
  previousUpdateId: number;
  updateId: number;
  bids: PriceLevels;
  asks: PriceLevels;
}

interface LocalBook {
  bids: Map<number, number>;
  asks: Map<number, number>;
  lastUpdateId: number;
  lastSnapshotTime: number;
  nextSnapshotAt: number;
  isLoadingSnapshot: boolean;
  changesSinceRequest: BookChange[];
}

const emptyBook = (): LocalBook => ({
  bids: new Map(), asks: new Map(), lastUpdateId: 0, lastSnapshotTime: 0, nextSnapshotAt: 0, isLoadingSnapshot: false, changesSinceRequest: [],
});

const setLevels = (side: Map<number, number>, levels: PriceLevels): void => {
  for (const [rawPrice, rawQuantity] of levels) {
    const price = Number(rawPrice);
    const quantity = Number(rawQuantity);
    if (quantity === 0) side.delete(price);
    else side.set(price, quantity);
  }
};

const applyChange = (book: LocalBook, change: BookChange): void => {
  setLevels(book.bids, change.bids);
  setLevels(book.asks, change.asks);
  book.lastUpdateId = change.updateId;
};

export class BinanceDepthStreamService extends BinanceWebSocketStreamBase {
  protected readonly label = 'Depth';
  private restClient: USDMClient | null = null;
  private subscribedSymbols = new Set<string>();
  private observers: DepthObserver[] = [];
  private books = new Map<string, LocalBook>();
  private snapshotTimer: ReturnType<typeof setInterval> | null = null;

  // Optional param keeps the override assignable to the base's `start()`
  // while every caller passes the REST client (used for periodic depth
  // snapshots). Captured before the base wires the WS client; base.start()
  // no-ops if already running.
  override start(restClient?: USDMClient): void {
    if (restClient) this.restClient = restClient;
    super.start();
  }

  protected override onStart(): void {
    this.snapshotTimer = setInterval(() => {
      void this.refreshSnapshots();
    }, ORDER_FLOW_DEFAULTS.BOOK_SNAPSHOT_INTERVAL_MS);
  }

  protected override onStop(): void {
    if (this.snapshotTimer) {
      clearInterval(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    this.subscribedSymbols.clear();
    this.books.clear();
  }

  protected onReconnected(): void {
    this.resubscribeAll();
  }

  subscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    if (!this.client || this.subscribedSymbols.has(s)) return;

    try {
      void this.client.subscribeDiffBookDepth(s, 100, 'usdm');
      this.subscribedSymbols.add(s);
      this.books.set(s, emptyBook());
      logger.trace({ symbol: s }, 'Subscribed to depth');
    } catch (error) {
      logger.error({ error: serializeError(error), symbol: s }, 'Failed to subscribe depth');
    }
  }

  unsubscribe(symbol: string): void {
    const s = symbol.toLowerCase();
    this.subscribedSymbols.delete(s);
    this.books.delete(s);
  }

  onDepthUpdate(handler: DepthObserver): () => void {
    this.observers.push(handler);
    return () => {
      const idx = this.observers.indexOf(handler);
      if (idx >= 0) this.observers.splice(idx, 1);
    };
  }

  getBook(symbol: string): { bids: DepthLevel[]; asks: DepthLevel[] } | null {
    const book = this.books.get(symbol.toLowerCase());
    if (!book) return null;

    return {
      bids: this.getTopLevels(book.bids, ORDER_FLOW_DEFAULTS.DEPTH_LEVELS, true),
      asks: this.getTopLevels(book.asks, ORDER_FLOW_DEFAULTS.DEPTH_LEVELS, false),
    };
  }

  getFullBook(symbol: string): { bids: Map<number, number>; asks: Map<number, number> } | null {
    const book = this.books.get(symbol.toLowerCase());
    if (!book) return null;
    return { bids: book.bids, asks: book.asks };
  }

  protected handleMessage(data: unknown): void {
    try {
      if (typeof data !== 'object' || data === null) return;

      const msg = data as Record<string, unknown>;
      const eventType = msg['eventType'] ?? msg['e'];
      if (eventType !== 'depthUpdate') return;

      const symbol = ((msg['symbol'] ?? msg['s']) as string)?.toLowerCase();
      if (!symbol) return;

      const book = this.books.get(symbol);
      if (!book) return;

      const change: BookChange = {
        previousUpdateId: Number(msg['pu'] ?? 0),
        updateId: Number(msg['finalUpdateId'] ?? msg['u'] ?? 0),
        bids: (msg['bidDepthDelta'] ?? msg['bids'] ?? msg['b'] ?? []) as PriceLevels,
        asks: (msg['askDepthDelta'] ?? msg['asks'] ?? msg['a'] ?? []) as PriceLevels,
      };
      const isSeeded = book.lastSnapshotTime > 0;
      if (isSeeded && change.updateId <= book.lastUpdateId) return;

      const hasMissedChanges = change.previousUpdateId > book.lastUpdateId;
      if (!isSeeded || hasMissedChanges) this.requestSnapshot(symbol, book);
      if (book.isLoadingSnapshot) book.changesSinceRequest.push(change);
      if (!isSeeded) return;

      applyChange(book, change);

      const topBids = this.getTopLevels(book.bids, ORDER_FLOW_DEFAULTS.DEPTH_LEVELS, true);
      const topAsks = this.getTopLevels(book.asks, ORDER_FLOW_DEFAULTS.DEPTH_LEVELS, false);

      const update: DepthUpdate = {
        symbol: symbol.toUpperCase(),
        bids: topBids,
        asks: topAsks,
        lastUpdateId: change.updateId,
        timestamp: Date.now(),
      };

      const wsService = getWebSocketService();
      if (wsService) {
        wsService.emitDepthUpdate(symbol.toUpperCase(), update);
      }

      for (const observer of this.observers) {
        try {
          observer(update);
        } catch (err) {
          logger.warn({ error: err }, 'Depth observer error');
        }
      }
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error handling depth message');
    }
  }

  private getTopLevels(map: Map<number, number>, count: number, descending: boolean): DepthLevel[] {
    const entries = Array.from(map.entries());
    entries.sort((a, b) => descending ? b[0] - a[0] : a[0] - b[0]);
    return entries.slice(0, count).map(([price, quantity]) => ({ price, quantity }));
  }

  private requestSnapshot(symbol: string, book: LocalBook): void {
    if (book.isLoadingSnapshot || Date.now() < book.nextSnapshotAt) return;
    void this.fetchSnapshot(symbol, book);
  }

  private async fetchSnapshot(symbol: string, book: LocalBook): Promise<void> {
    if (!this.restClient) return;

    book.isLoadingSnapshot = true;
    book.nextSnapshotAt = Date.now() + SNAPSHOT_RETRY_MS;
    book.changesSinceRequest = [];

    try {
      const snapshot = await this.restClient.getOrderBook({ symbol: symbol.toUpperCase(), limit: SNAPSHOT_LEVELS });
      if (this.books.get(symbol) !== book) return;

      book.bids.clear();
      book.asks.clear();
      setLevels(book.bids, snapshot.bids);
      setLevels(book.asks, snapshot.asks);
      book.lastUpdateId = snapshot.lastUpdateId;
      book.lastSnapshotTime = Date.now();

      const newerChanges = book.changesSinceRequest.filter(({ updateId }) => updateId > snapshot.lastUpdateId);
      const missesChanges = (newerChanges[0]?.previousUpdateId ?? 0) > snapshot.lastUpdateId;
      if (missesChanges) book.lastSnapshotTime = 0;
      for (const change of newerChanges) applyChange(book, change);
      logger.trace({ symbol, bids: book.bids.size, asks: book.asks.size }, 'Depth snapshot loaded');
    } catch (error) {
      const errStr = JSON.stringify(error);
      if (errStr.includes('Invalid symbol') || (error && typeof error === 'object' && 'code' in error && (error as Record<string, unknown>)['code'] === -1121)) {
        logger.warn({ symbol }, 'Invalid symbol for depth, unsubscribing');
        this.subscribedSymbols.delete(symbol);
        this.books.delete(symbol);
        return;
      }
      book.nextSnapshotAt = Date.now() + ORDER_FLOW_DEFAULTS.BOOK_SNAPSHOT_INTERVAL_MS;
      logger.error({ error: serializeError(error), symbol }, 'Failed to fetch depth snapshot');
    } finally {
      book.isLoadingSnapshot = false;
      book.changesSinceRequest = [];
    }
  }

  private async refreshSnapshots(): Promise<void> {
    const now = Date.now();
    for (const symbol of this.subscribedSymbols) {
      const book = this.books.get(symbol);
      if (!book || book.isLoadingSnapshot || now - book.lastSnapshotTime < ORDER_FLOW_DEFAULTS.BOOK_SNAPSHOT_INTERVAL_MS) continue;
      await this.fetchSnapshot(symbol, book);
    }
  }

  private resubscribeAll(): void {
    const symbols = Array.from(this.subscribedSymbols);
    this.subscribedSymbols.clear();
    this.books.clear();
    for (const s of symbols) {
      this.subscribe(s);
    }
    logger.info({ count: symbols.length }, 'Depth resubscription complete');
  }

  getSubscribedSymbols(): string[] {
    return Array.from(this.subscribedSymbols);
  }
}

export const binanceDepthStreamService = new BinanceDepthStreamService();
