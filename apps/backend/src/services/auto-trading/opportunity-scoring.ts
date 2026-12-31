import type { MarketType } from '@marketmind/types';
import { and, count, gte, inArray } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { setupDetections, strategyPerformance } from '../../db/schema';
import { get24hrTickerData, type Ticker24hr } from '../binance/binance-exchange-info';
import { logger } from '../../logging/logger';
import { getMarketCapDataService, type TopCoin } from '../market-data/market-cap-data';

export interface ScoringWeights {
  marketCapRank: number;
  volume: number;
  volatility: number;
  priceChange: number;
  setupFrequency: number;
  winRate: number;
  profitFactor: number;
}

const DEFAULT_WEIGHTS: ScoringWeights = {
  marketCapRank: 0.15,
  volume: 0.20,
  volatility: 0.10,
  priceChange: 0.05,
  setupFrequency: 0.15,
  winRate: 0.15,
  profitFactor: 0.20,
};

export interface SymbolScore {
  symbol: string;
  compositeScore: number;
  marketCapRank: number;
  breakdown: {
    marketCapScore: number;
    volumeScore: number;
    volatilityScore: number;
    priceChangeScore: number;
    setupFrequencyScore: number;
    winRateScore: number;
    profitFactorScore: number;
  };
  rawData: {
    marketCap: number;
    volume24h: number;
    priceChange24h: number;
    setupCount7d: number;
    winRate: number | null;
    profitFactor: number | null;
  };
}

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const NEUTRAL_SCORE = 50;
const POINTS_PER_PROFIT_FACTOR = 50;
const MARKET_CAP_TIERS = [
  { upToRank: 10, score: 100 },
  { upToRank: 25, score: 90 },
  { upToRank: 50, score: 80 },
  { upToRank: 75, score: 70 },
];
const VOLATILITY_SCORING = { optimalRange: { min: 0.2, max: 0.6 }, lowestScore: 30, pointsLostPerExcess: 150 };
const PRICE_CHANGE_LIMITS = { STILL: 0.5, MOVING: 3, STRONG: 8, STRETCHED: 15 } as const;
const PRICE_CHANGE_SCORES = { STILL: 30, MOVING_FROM: 70, STRETCHED: 90, OVEREXTENDED: 70 } as const;

export class OpportunityScoringService {
  private scoreCache = new Map<MarketType, CacheEntry<SymbolScore[]>>();
  private cacheTTL = 10 * TIME_MS.MINUTE;
  private weights: ScoringWeights = DEFAULT_WEIGHTS;

  setWeights(weights: Partial<ScoringWeights>): void {
    this.weights = { ...DEFAULT_WEIGHTS, ...weights };
  }

  setCacheTTL(ttl: number): void {
    this.cacheTTL = ttl;
  }

  async getSymbolScores(
    marketType: MarketType = 'FUTURES',
    limit = 100
  ): Promise<SymbolScore[]> {
    const cached = this.getFromCache(marketType);
    if (cached) {
      return cached.slice(0, limit);
    }

    const scores = await this.calculateScores(marketType, limit);
    this.setCache(marketType, scores);
    return scores;
  }

  async getTopSymbolsByScore(
    marketType: MarketType = 'FUTURES',
    limit = 20
  ): Promise<string[]> {
    const scores = await this.getSymbolScores(marketType, limit);
    return scores.map((s) => s.symbol);
  }

  private async calculateScores(
    marketType: MarketType,
    limit: number
  ): Promise<SymbolScore[]> {
    const marketCapService = getMarketCapDataService();
    const topCoins = await marketCapService.getTopCoinsByMarketCap(limit, marketType);

    if (topCoins.length === 0) {
      logger.warn('No coins returned from market cap service');
      return [];
    }

    const symbols = topCoins.map((c) => c.binanceSymbol);
    const tickerData = await get24hrTickerData(symbols, marketType);

    const [setupCounts, performanceData] = await Promise.all([
      this.getSetupCounts(symbols),
      this.getPerformanceData(symbols),
    ]);

    const volumeMax = Math.max(...topCoins.map((c) => c.volume24h), 1);
    const volatilityValues = this.calculateVolatilities(topCoins, tickerData);
    const volatilityMax = Math.max(...volatilityValues, 1);

    const scores: SymbolScore[] = topCoins.map((coin, index) => {
      const setupCount = setupCounts.get(coin.binanceSymbol) ?? 0;
      const performance = performanceData.get(coin.binanceSymbol);

      const marketCapScore = this.calculateMarketCapScore(coin.marketCapRank);
      const volumeScore = this.normalizeScore(coin.volume24h, volumeMax);
      const volatilityScore = this.calculateVolatilityScore(
        volatilityValues[index] ?? 0,
        volatilityMax
      );
      const priceChangeScore = this.calculatePriceChangeScore(coin.priceChangePercent24h);
      const setupFrequencyScore = Math.min(100, setupCount * 10);
      const winRateScore = performance?.winRate ?? NEUTRAL_SCORE;
      const profitFactorScore = performance?.profitFactor != null
        ? Math.min(100, performance.profitFactor * POINTS_PER_PROFIT_FACTOR)
        : NEUTRAL_SCORE;

      const compositeScore =
        marketCapScore * this.weights.marketCapRank +
        volumeScore * this.weights.volume +
        volatilityScore * this.weights.volatility +
        priceChangeScore * this.weights.priceChange +
        setupFrequencyScore * this.weights.setupFrequency +
        winRateScore * this.weights.winRate +
        profitFactorScore * this.weights.profitFactor;

      return {
        symbol: coin.binanceSymbol,
        compositeScore,
        marketCapRank: coin.marketCapRank,
        breakdown: {
          marketCapScore,
          volumeScore,
          volatilityScore,
          priceChangeScore,
          setupFrequencyScore,
          winRateScore,
          profitFactorScore,
        },
        rawData: {
          marketCap: coin.marketCap,
          volume24h: coin.volume24h,
          priceChange24h: coin.priceChangePercent24h,
          setupCount7d: setupCount,
          winRate: performance?.winRate ?? null,
          profitFactor: performance?.profitFactor ?? null,
        },
      };
    });

    scores.sort((a, b) => b.compositeScore - a.compositeScore);
    return scores;
  }

  private calculateMarketCapScore(rank: number): number {
    const tier = MARKET_CAP_TIERS.find(({ upToRank }) => rank <= upToRank);
    return tier?.score ?? Math.max(NEUTRAL_SCORE, 100 - rank * 0.5);
  }

  private normalizeScore(value: number, max: number): number {
    if (max === 0) return NEUTRAL_SCORE;
    return (value / max) * 100;
  }

  private calculateVolatilityScore(volatility: number, maxVolatility: number): number {
    const normalizedVol = maxVolatility > 0 ? volatility / maxVolatility : 0;
    const { optimalRange, lowestScore, pointsLostPerExcess } = VOLATILITY_SCORING;

    if (normalizedVol >= optimalRange.min && normalizedVol <= optimalRange.max) {
      return 100;
    }

    if (normalizedVol < optimalRange.min) {
      return NEUTRAL_SCORE + (normalizedVol / optimalRange.min) * (100 - NEUTRAL_SCORE);
    }

    const excess = normalizedVol - optimalRange.max;
    return Math.max(lowestScore, 100 - excess * pointsLostPerExcess);
  }

  private calculatePriceChangeScore(priceChangePercent: number): number {
    const absChange = Math.abs(priceChangePercent);

    const { STILL, MOVING, STRONG, STRETCHED } = PRICE_CHANGE_LIMITS;
    if (absChange < STILL) return PRICE_CHANGE_SCORES.STILL;
    if (absChange <= MOVING) return PRICE_CHANGE_SCORES.MOVING_FROM + absChange * 10;
    if (absChange <= STRONG) return 100;
    return absChange <= STRETCHED ? PRICE_CHANGE_SCORES.STRETCHED : PRICE_CHANGE_SCORES.OVEREXTENDED;
  }

  private calculateVolatilities(coins: TopCoin[], tickerData: Map<string, Ticker24hr>): number[] {
    return coins.map((coin) => {
      const ticker = tickerData.get(coin.binanceSymbol);
      if (!ticker) return 0;

      const range = ticker.highPrice - ticker.lowPrice;
      const avgPrice = ticker.weightedAvgPrice || coin.currentPrice;
      return avgPrice > 0 ? (range / avgPrice) * 100 : 0;
    });
  }

  private async getSetupCounts(symbols: string[]): Promise<Map<string, number>> {
    const sevenDaysAgo = new Date(Date.now() - TIME_MS.WEEK);

    try {
      const results = await db
        .select({
          symbol: setupDetections.symbol,
          count: count(),
        })
        .from(setupDetections)
        .where(
          and(
            inArray(setupDetections.symbol, symbols),
            gte(setupDetections.detectedAt, sevenDaysAgo)
          )
        )
        .groupBy(setupDetections.symbol);

      return new Map(results.map((r) => [r.symbol, r.count]));
    } catch (error) {
      logger.error({ error }, 'Error fetching setup counts');
      return new Map();
    }
  }

  private async getPerformanceData(
    symbols: string[]
  ): Promise<Map<string, { winRate: number; profitFactor: number }>> {
    try {
      const results = await db
        .select({
          symbol: strategyPerformance.symbol,
          winRate: strategyPerformance.winRate,
          avgWin: strategyPerformance.avgWin,
          avgLoss: strategyPerformance.avgLoss,
        })
        .from(strategyPerformance)
        .where(inArray(strategyPerformance.symbol, symbols));

      const aggregated = new Map<string, { totalWinRate: number; count: number; totalProfitFactor: number }>();

      for (const r of results) {
        const existing = aggregated.get(r.symbol) ?? { totalWinRate: 0, count: 0, totalProfitFactor: 0 };
        const winRate = parseFloat(r.winRate);
        const avgWin = parseFloat(r.avgWin);
        const avgLoss = parseFloat(r.avgLoss);
        const profitFactor = avgLoss > 0 ? avgWin / avgLoss : 1;

        aggregated.set(r.symbol, {
          totalWinRate: existing.totalWinRate + winRate,
          count: existing.count + 1,
          totalProfitFactor: existing.totalProfitFactor + profitFactor,
        });
      }

      return new Map(
        [...aggregated.entries()].map(([symbol, data]) => [
          symbol,
          {
            winRate: data.totalWinRate / data.count,
            profitFactor: data.totalProfitFactor / data.count,
          },
        ])
      );
    } catch (error) {
      logger.error({ error }, 'Error fetching performance data');
      return new Map();
    }
  }

  private getFromCache(marketType: MarketType): SymbolScore[] | null {
    const cached = this.scoreCache.get(marketType);
    if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
      return cached.data;
    }
    return null;
  }

  private setCache(marketType: MarketType, data: SymbolScore[]): void {
    this.scoreCache.set(marketType, { data, timestamp: Date.now() });
  }

  clearCache(marketType?: MarketType): void {
    if (marketType) {
      this.scoreCache.delete(marketType);
    } else {
      this.scoreCache.clear();
    }
  }
}

let opportunityScoringService: OpportunityScoringService | null = null;

export const getOpportunityScoringService = (): OpportunityScoringService => {
  opportunityScoringService ??= new OpportunityScoringService();
  return opportunityScoringService;
};

