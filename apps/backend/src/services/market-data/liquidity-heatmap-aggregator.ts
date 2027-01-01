import type { LiquidityHeatmapBucket, LiquidityHeatmapLiquidation, LiquidityHeatmapSnapshot } from '@marketmind/types';
import { LIQUIDITY_HEATMAP } from '../../constants/heatmap';
import { logger } from '../../logging/logger';
import type { BinanceDepthStreamService } from '../binance/binance-depth-stream';
import type { BinanceLiquidationStreamService } from '../binance/binance-liquidation-stream';
import { getWebSocketService } from '../websocket';
import {
  accumulateBook,
  alignToBucket,
  estimateLiquidationLevels,
  estimateMidPrice,
  largestBucketQuantity,
  priceBinSizeFor,
  toHeatmapBucket,
  type OpenBucket,
  type OrderBookSides,
} from './liquidity-heatmap-bins';
import { readHeatmapBuckets, storeHeatmapBuckets } from './liquidity-heatmap-storage';

const MAX_LIQUIDATION_HISTORY = 200;

interface SymbolState {
  priceBinSize: number;
  openBucket: OpenBucket | null;
  buckets: LiquidityHeatmapBucket[];
  maxQuantity: number;
  unpersisted: LiquidityHeatmapBucket[];
  loadPromise: Promise<void> | null;
  liquidations: LiquidityHeatmapLiquidation[];
  lastMidPrice: number;
}

const dropOldest = (items: unknown[], limit: number): boolean =>
  items.length > limit && items.splice(0, items.length - limit).length > 0;

const closeBucket = (state: SymbolState): LiquidityHeatmapBucket | null => {
  const { openBucket } = state;
  state.openBucket = null;
  if (!openBucket || (openBucket.bids.size === 0 && openBucket.asks.size === 0)) return null;

  const bucket = toHeatmapBucket(openBucket);
  state.buckets.push(bucket);
  state.unpersisted.push(bucket);
  state.maxQuantity = Math.max(state.maxQuantity, largestBucketQuantity(bucket));
  return bucket;
};

const loadStoredBuckets = async (symbol: string, state: SymbolState): Promise<void> => {
  try {
    const stored = await readHeatmapBuckets(symbol);
    if (stored.length === 0) return;

    state.buckets = stored.map(({ bucket }) => bucket);
    dropOldest(state.buckets, LIQUIDITY_HEATMAP.MAX_BUCKETS_MEMORY);
    for (const { maxQuantity } of stored) if (maxQuantity > state.maxQuantity) state.maxQuantity = maxQuantity;

    logger.info({ symbol, loaded: stored.length }, 'Loaded heatmap history from DB');
  } catch (error) {
    logger.error({ error, symbol }, 'Failed to load heatmap from DB');
  }
};

const persistBuckets = async (symbol: string, state: SymbolState): Promise<void> => {
  const batch = state.unpersisted.splice(0, state.unpersisted.length);
  if (batch.length === 0) return;

  try {
    await storeHeatmapBuckets(symbol, state.priceBinSize, batch);
    logger.trace({ symbol, count: batch.length }, 'Persisted heatmap buckets');
  } catch (error) {
    logger.error({ error, symbol }, 'Failed to persist heatmap buckets');
    if (state.unpersisted.length < LIQUIDITY_HEATMAP.MAX_BUCKETS_MEMORY) state.unpersisted.push(...batch);
  }
};

const emitBucket = (symbol: string, bucket: LiquidityHeatmapBucket, state: SymbolState): void =>
  getWebSocketService()?.emitLiquidityHeatmapBucket(symbol, bucket, state.priceBinSize, state.maxQuantity);

const publishClosedBucket = (symbol: string, state: SymbolState): void => {
  closeBucket(state);
  const evicted = dropOldest(state.buckets, LIQUIDITY_HEATMAP.MAX_BUCKETS_MEMORY);
  const lastBucket = state.buckets.at(-1);
  if (lastBucket) emitBucket(symbol, lastBucket, state);
  if (evicted) state.maxQuantity = Math.max(0, ...state.buckets.map(largestBucketQuantity));
  if (state.unpersisted.length >= LIQUIDITY_HEATMAP.PERSIST_BATCH_SIZE) void persistBuckets(symbol, state);
};

const persistAll = async (states: [symbol: string, state: SymbolState][]): Promise<void> => {
  await Promise.all(states.map(([symbol, state]) => {
    closeBucket(state);
    return persistBuckets(symbol, state);
  }));
};

export class LiquidityHeatmapAggregator {
  private symbols = new Map<string, SymbolState>();
  private allowedSymbols = new Set<string>();
  private depthService: BinanceDepthStreamService | null = null;
  private unsubscribeLiquidation: (() => void) | null = null;
  private sampleTimer: ReturnType<typeof setInterval> | null = null;

  start(depthService: BinanceDepthStreamService, liquidationService: BinanceLiquidationStreamService, initialSymbols: string[]): void {
    this.depthService = depthService;
    for (const symbol of initialSymbols) this.allowedSymbols.add(symbol.toUpperCase());

    this.unsubscribeLiquidation = liquidationService.onLiquidation((event) =>
      this.recordLiquidation(event as LiquidityHeatmapLiquidation & { _symbol: string }));

    this.sampleTimer = setInterval(() => this.sampleAll(depthService), LIQUIDITY_HEATMAP.SAMPLE_INTERVAL_MS);
    logger.trace({ symbols: [...this.allowedSymbols] }, 'Liquidity heatmap aggregator started');
  }

  addSymbol(symbol: string): void {
    this.allowedSymbols.add(symbol.toUpperCase());
    this.depthService?.subscribe(symbol.toLowerCase());
  }

  removeSymbol(symbol: string): void {
    const key = symbol.toUpperCase();
    this.allowedSymbols.delete(key);
    const state = this.symbols.get(key);
    if (!state) return;
    closeBucket(state);
    void persistBuckets(key, state);
    this.symbols.delete(key);
  }

  async stop(): Promise<void> {
    this.unsubscribeLiquidation?.();
    this.unsubscribeLiquidation = null;
    if (this.sampleTimer) clearInterval(this.sampleTimer);
    this.sampleTimer = null;
    this.depthService = null;
    const states = [...this.symbols];
    this.symbols.clear();
    await persistAll(states);
    logger.info('Liquidity heatmap aggregator stopped');
  }

  async getSnapshot(symbol: string): Promise<LiquidityHeatmapSnapshot | null> {
    const state = this.symbols.get(symbol);
    if (!state) return null;
    await state.loadPromise;
    if (state.buckets.length === 0) return null;

    return {
      symbol,
      priceBinSize: state.priceBinSize,
      buckets: state.buckets.slice(-LIQUIDITY_HEATMAP.SNAPSHOT_MAX_BUCKETS),
      maxQuantity: state.maxQuantity,
      liquidations: state.liquidations,
      estimatedLevels: estimateLiquidationLevels(state.lastMidPrice),
    };
  }

  private recordLiquidation({ _symbol: symbol, price, quantity, side, time }: LiquidityHeatmapLiquidation & { _symbol: string }): void {
    const state = this.allowedSymbols.has(symbol) ? this.symbols.get(symbol) : undefined;
    if (!state) return;
    state.liquidations.push({ price, quantity, side, time });
    dropOldest(state.liquidations, MAX_LIQUIDATION_HISTORY);
  }

  private stateOf(symbol: string, referencePrice: number): SymbolState {
    const existing = this.symbols.get(symbol);
    if (existing) return existing;

    const state: SymbolState = {
      priceBinSize: priceBinSizeFor(referencePrice),
      openBucket: null,
      buckets: [],
      maxQuantity: 0,
      unpersisted: [],
      loadPromise: null,
      liquidations: [],
      lastMidPrice: referencePrice,
    };
    this.symbols.set(symbol, state);
    state.loadPromise = loadStoredBuckets(symbol, state).finally(() => { state.loadPromise = null; });
    return state;
  }

  private sampleAll(depthService: BinanceDepthStreamService): void {
    const now = Date.now();
    for (const symbol of this.allowedSymbols) {
      const book = depthService.getFullBook(symbol);
      if (book) this.sample(symbol, book, now);
    }
  }

  private sample(symbol: string, book: OrderBookSides, now: number): void {
    const midPrice = estimateMidPrice(book);
    if (midPrice <= 0) return;

    const state = this.stateOf(symbol, midPrice);
    if (state.loadPromise) return;
    state.lastMidPrice = midPrice;

    const bucketTime = alignToBucket(now);
    if (state.openBucket && state.openBucket.time !== bucketTime) publishClosedBucket(symbol, state);
    state.openBucket ??= { time: bucketTime, bids: new Map(), asks: new Map() };

    accumulateBook(book, state.openBucket, state.priceBinSize);
    emitBucket(symbol, toHeatmapBucket(state.openBucket), state);
  }
}

export const liquidityHeatmapAggregator = new LiquidityHeatmapAggregator();
