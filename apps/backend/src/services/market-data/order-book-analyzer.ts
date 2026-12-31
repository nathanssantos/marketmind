import type { MarketType } from '@marketmind/types';
import type { MainClient, OrderBookRow, USDMClient } from 'binance';
import { INDICATOR_CACHE, ORDER_BOOK } from '../../constants';
import { KeyedCache } from '../../utils/cache';
import { createBinanceClientForPrices, createBinanceFuturesClientForPrices } from '../binance/binance-client';
import { logger, serializeError } from '../../logging/logger';

interface OrderBookLevel {
  price: number;
  quantity: number;
}

interface LiquidityWall extends OrderBookLevel {
  totalValue: number;
  percentFromPrice: number;
}

export interface OrderBookAnalysis {
  symbol: string;
  imbalanceRatio: number;
  bidWalls: LiquidityWall[];
  askWalls: LiquidityWall[];
  bidVolume: number;
  askVolume: number;
  spread: number;
  spreadPercent: number;
  midPrice: number;
  depth: number;
  pressure: 'BUYING' | 'SELLING' | 'NEUTRAL';
  timestamp: Date;
}

const emptyAnalysis = (symbol: string): OrderBookAnalysis => ({
  symbol,
  imbalanceRatio: 1,
  bidWalls: [],
  askWalls: [],
  bidVolume: 0,
  askVolume: 0,
  spread: 0,
  spreadPercent: 0,
  midPrice: 0,
  depth: 0,
  pressure: 'NEUTRAL',
  timestamp: new Date(),
});

const readLevel = ([price, quantity]: OrderBookRow): OrderBookLevel => ({
  price: parseFloat(String(price)),
  quantity: parseFloat(String(quantity)),
});

const volumeOf = (levels: OrderBookLevel[]): number =>
  levels.reduce((sum, { price, quantity }) => sum + quantity * price, 0);

const detectWalls = (levels: OrderBookLevel[], midPrice: number): LiquidityWall[] => {
  const averageQuantity = levels.reduce((sum, { quantity }) => sum + quantity, 0) / levels.length;
  const threshold = averageQuantity * ORDER_BOOK.WALL_THRESHOLD_MULTIPLIER;
  const walls = levels
    .filter(({ quantity }) => quantity >= threshold)
    .map(({ price, quantity }) => ({
      price,
      quantity,
      totalValue: price * quantity,
      percentFromPrice: Math.abs((price - midPrice) / midPrice) * 100,
    }));
  walls.sort((a, b) => b.totalValue - a.totalValue);
  return walls.slice(0, ORDER_BOOK.MAX_WALLS_RETURNED);
};

const pressureOf = (imbalanceRatio: number): OrderBookAnalysis['pressure'] => {
  if (Math.abs(imbalanceRatio - 1) <= ORDER_BOOK.IMBALANCE_NEUTRAL_THRESHOLD) return 'NEUTRAL';
  return imbalanceRatio > 1 ? 'BUYING' : 'SELLING';
};

const analyze = (symbol: string, bids: OrderBookLevel[], asks: OrderBookLevel[]): OrderBookAnalysis => {
  const [bestBid] = bids;
  const [bestAsk] = asks;
  if (!bestBid || !bestAsk) return emptyAnalysis(symbol);

  const midPrice = (bestBid.price + bestAsk.price) / 2;
  const spread = bestAsk.price - bestBid.price;
  const bidVolume = volumeOf(bids);
  const askVolume = volumeOf(asks);
  const imbalanceRatio = bidVolume + askVolume > 0 ? bidVolume / askVolume : 1;

  return {
    symbol,
    imbalanceRatio,
    bidWalls: detectWalls(bids, midPrice),
    askWalls: detectWalls(asks, midPrice),
    bidVolume,
    askVolume,
    spread,
    spreadPercent: (spread / midPrice) * 100,
    midPrice,
    depth: ORDER_BOOK.DEFAULT_DEPTH_LIMIT,
    pressure: pressureOf(imbalanceRatio),
    timestamp: new Date(),
  };
};

export class OrderBookAnalyzerService {
  private readonly futuresClient: USDMClient = createBinanceFuturesClientForPrices();
  private readonly spotClient: MainClient = createBinanceClientForPrices();
  private readonly cache = new KeyedCache<OrderBookAnalysis>(INDICATOR_CACHE.ORDER_BOOK_TTL);

  async getOrderBookAnalysis(symbol: string, marketType: MarketType = 'FUTURES'): Promise<OrderBookAnalysis> {
    const cacheKey = `${symbol}:${marketType}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const analysis = await this.fetchAnalysis(symbol, marketType);
    this.cache.set(cacheKey, analysis);
    return analysis;
  }

  private async fetchAnalysis(symbol: string, marketType: MarketType): Promise<OrderBookAnalysis> {
    try {
      const client = marketType === 'FUTURES' ? this.futuresClient : this.spotClient;
      const { bids, asks } = await client.getOrderBook({ symbol, limit: ORDER_BOOK.DEFAULT_DEPTH_LIMIT });
      return analyze(symbol, bids.map(readLevel), asks.map(readLevel));
    } catch (error) {
      logger.warn({ error: serializeError(error), symbol, marketType }, '[OrderBook] Failed to fetch order book');
      return emptyAnalysis(symbol);
    }
  }

  clearCache(): void {
    this.cache.clear();
  }

  setCacheTTL(ttl: number): void {
    this.cache.setTTL(ttl);
  }
}

let orderBookAnalyzerService: OrderBookAnalyzerService | null = null;

export const getOrderBookAnalyzerService = (): OrderBookAnalyzerService => {
  orderBookAnalyzerService ??= new OrderBookAnalyzerService();
  return orderBookAnalyzerService;
};
