import type { MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { INTERVAL_MS, TIME_MS, ROTATION_FILTERS } from '../../constants';
import { db } from '../../db';
import { activeWatchers } from '../../db/schema';
import { tradeExecutionQueries } from '../database/tradeExecutionQueries';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService, type OrderBudget } from './min-notional-filter';
import { getOpportunityScoringService, type SymbolScore } from './opportunity-scoring';
import { adjustScoresToTheDirection, adjustScoresToTheMarket, type RotationMarket } from './rotation/score-adjustments';
import { outputRotationResults, RotationLogBuffer } from './watcher-batch-logger';

export const getIntervalMs = (interval: string): number => {
  const ms = (INTERVAL_MS as Partial<Record<string, number>>)[interval];
  if (!ms) {
    logger.warn({ interval }, '[DynamicRotation] Invalid interval, using 1h fallback');
  }
  return ms ?? TIME_MS.HOUR;
};

export interface RotationConfig {
  enabled: boolean;
  limit: number;
  interval: string;
  excludedSymbols: string[];
  marketType: MarketType;
  orderBudget?: OrderBudget;
  useBtcCorrelationFilter?: boolean;
  useBtcDominanceCheck?: boolean;
  btcDominanceThreshold?: number;
  useAdxTrendStrength?: boolean;
  adxMinThreshold?: number;
  useAltcoinSeasonIndex?: boolean;
  useOrderBookAnalysis?: boolean;
  minImbalanceRatio?: number;
  directionMode?: 'auto' | 'long_only' | 'short_only';
}

export interface RotationResult extends Partial<RotationMarket> {
  added: string[];
  removed: string[];
  kept: string[];
  keptForTheirTrade: string[];
  targetLimit: number;
  skippedInsufficientKlines: string[];
  skippedInsufficientCapital: string[];
  skippedTrend: string[];
  directionMode?: 'auto' | 'long_only' | 'short_only';
  timestamp: Date;
}

interface Ranking {
  config: Pick<RotationConfig, 'limit' | 'excludedSymbols'>;
  rankBySymbol: ReadonlyMap<string, number>;
  previousRankBySymbol: ReadonlyMap<string, number>;
  symbolsInTrade: ReadonlySet<string>;
}

const CANDIDATES_PER_SLOT = { WITH_BUDGET: 4, WITHOUT_BUDGET: 2 } as const;

const readAffordableScores = async (walletId: string, config: RotationConfig): Promise<{ scores: SymbolScore[]; skippedInsufficientCapital: string[] }> => {
  const { limit, marketType, orderBudget, excludedSymbols: symbolsLeftOut } = config;
  const candidatesPerSlot = orderBudget ? CANDIDATES_PER_SLOT.WITH_BUDGET : CANDIDATES_PER_SLOT.WITHOUT_BUDGET;
  const allScores = await getOpportunityScoringService().getSymbolScores(marketType, limit * candidatesPerSlot);

  logger.info({
    walletId,
    targetLimit: limit,
    fetchedSymbols: allScores.length,
    hasOrderBudget: !!orderBudget,
    useBtcCorrelationFilter: config.useBtcCorrelationFilter,
    walletBalance: orderBudget?.walletBalance,
  }, '[DynamicRotation] Starting rotation');

  const scores = allScores
    .filter((s) => !symbolsLeftOut.includes(s.symbol))
    .map((s) => ({ ...s }));
  if (!orderBudget) return { scores, skippedInsufficientCapital: [] };

  const { eligibleSymbols, excludedSymbols } =
    await getMinNotionalFilterService().affordableSymbols({ symbols: scores.map((s) => s.symbol), ...orderBudget, marketType });
  const eligibleSet = new Set(eligibleSymbols);
  const affordableScores = scores.filter((s) => eligibleSet.has(s.symbol));

  logger.info({
    eligibleSymbolsCount: eligibleSymbols.length,
    excludedByCapital: excludedSymbols.length,
    remainingScores: affordableScores.length,
  }, '[DynamicRotation] Capital filter applied');

  return { scores: affordableScores, skippedInsufficientCapital: excludedSymbols };
};

const readWatchedSymbols = async (walletId: string, { interval, marketType }: RotationConfig): Promise<Set<string>> => {
  const currentWatchers = await db
    .select()
    .from(activeWatchers)
    .where(
      and(
        eq(activeWatchers.walletId, walletId),
        eq(activeWatchers.isManual, false),
        eq(activeWatchers.interval, interval),
        eq(activeWatchers.marketType, marketType)
      )
    );
  return new Set(currentWatchers.map((w) => w.symbol));
};

const previousRankOf = (symbol: string, { config, previousRankBySymbol, symbolsInTrade }: Ranking): number | undefined =>
  previousRankBySymbol.get(symbol) ?? (symbolsInTrade.has(symbol) ? config.limit : undefined);

const hasLeftTheRanking = (symbol: string, ranking: Ranking): boolean => {
  const { config, rankBySymbol } = ranking;
  const currentRank = rankBySymbol.get(symbol);
  const previousRank = previousRankOf(symbol, ranking);

  if (config.excludedSymbols.includes(symbol)) return true;
  if ((currentRank && currentRank <= config.limit) || !previousRank) return false;
  if (!currentRank) return rankBySymbol.size > 0;
  return currentRank - previousRank >= ROTATION_FILTERS.HYSTERESIS_THRESHOLD;
};

const splitWatched = (currentSymbols: ReadonlySet<string>, ranking: Ranking): Pick<RotationResult, 'removed' | 'kept' | 'keptForTheirTrade'> => {
  const { config: { limit }, rankBySymbol, symbolsInTrade } = ranking;
  const symbols = [...currentSymbols];
  const leaving = new Set(symbols.filter((symbol) => hasLeftTheRanking(symbol, ranking)));
  const removed = symbols.filter((symbol) => leaving.has(symbol) && !symbolsInTrade.has(symbol));
  const kept = symbols.filter((symbol) => !leaving.has(symbol) || symbolsInTrade.has(symbol));
  const keptForTheirTrade = kept.filter((symbol) => leaving.has(symbol));
  if (kept.length <= limit) return { removed, kept, keptForTheirTrade };

  const rankOf = (symbol: string): number => (symbolsInTrade.has(symbol) ? 0 : rankBySymbol.get(symbol) ?? Infinity);
  kept.sort((a, b) => rankOf(a) - rankOf(b));
  const excess = kept.slice(limit);
  return {
    removed: [...removed, ...excess.filter((symbol) => !symbolsInTrade.has(symbol))],
    kept: [...kept.slice(0, limit), ...excess.filter((symbol) => symbolsInTrade.has(symbol))],
    keptForTheirTrade,
  };
};

const rankingToRemember = (currentSymbols: ReadonlySet<string>, ranking: Ranking): Map<string, number> => {
  const { config: { limit }, rankBySymbol, symbolsInTrade } = ranking;
  const unrankedRank = rankBySymbol.size + 1;
  const remembered = new Map(rankBySymbol);
  for (const symbol of currentSymbols) {
    const rank = rankBySymbol.get(symbol) ?? unrankedRank;
    const previousRank = previousRankOf(symbol, ranking);
    const keepsPreviousRank = symbolsInTrade.has(symbol) && previousRank && rank > limit;
    remembered.set(symbol, keepsPreviousRank ? Math.min(previousRank, rank) : rank);
  }
  return remembered;
};

const warnAboutNoSymbolLeft = (context: { walletId: string; marketType: MarketType; currentWatchersCount: number; keptCount: number; btcTrend: RotationMarket['btcTrend'] }): void => {
  logger.warn(
    { ...context, symbolsAfterCapitalFilter: 0, filterReason: 'capital requirements' },
    '[DynamicRotation] ! All symbols filtered by capital requirements - keeping existing watchers'
  );
};

export class DynamicSymbolRotationService {
  private previousRankings = new Map<string, Map<string, number>>();
  private rotationHistory = new Map<string, RotationResult[]>();

  async executeRotation(
    walletId: string,
    _userId: string,
    config: RotationConfig
  ): Promise<RotationResult> {
    try {
      return await this.rotate(walletId, config);
    } catch (error) {
      logger.error({ error, walletId }, '[DynamicRotation] Error during rotation');
      return {
        added: [],
        removed: [],
        kept: [],
        keptForTheirTrade: [],
        targetLimit: config.limit,
        skippedInsufficientKlines: [],
        skippedInsufficientCapital: [],
        skippedTrend: [],
        btcTrend: 'NEUTRAL',
        isChoppyMarket: false,
        timestamp: new Date(),
      };
    }
  }

  private async rotate(walletId: string, config: RotationConfig): Promise<RotationResult> {
    const { limit, marketType } = config;
    const logBuffer = new RotationLogBuffer(walletId, config.interval);
    const { scores, skippedInsufficientCapital } = await readAffordableScores(walletId, config);

    const market = await adjustScoresToTheMarket(scores, config);
    const directionMode = adjustScoresToTheDirection(scores, config.directionMode);

    scores.sort((a, b) => b.compositeScore - a.compositeScore);
    const optimalSymbols = scores.slice(0, limit).map((s) => s.symbol);

    const currentSymbols = await readWatchedSymbols(walletId, config);
    const symbolsInTrade = new Set(
      currentSymbols.size > 0 ? await tradeExecutionQueries.listSymbolsInAutomaticTrades(walletId, marketType) : []
    );

    const ranking: Ranking = {
      config,
      rankBySymbol: new Map(scores.map((s, i) => [s.symbol, i + 1])),
      previousRankBySymbol: this.previousRankings.get(walletId) ?? new Map<string, number>(),
      symbolsInTrade,
    };
    const { removed, kept, keptForTheirTrade } = splitWatched(currentSymbols, ranking);

    if (scores.length === 0 && currentSymbols.size > 0) {
      warnAboutNoSymbolLeft({ walletId, marketType, currentWatchersCount: currentSymbols.size, keptCount: kept.length, btcTrend: market.btcTrend });
    }

    const slotsAvailable = Math.max(0, limit - kept.length);
    const added = optimalSymbols.filter((symbol) => !currentSymbols.has(symbol) && !kept.includes(symbol)).slice(0, slotsAvailable);
    this.previousRankings.set(walletId, rankingToRemember(currentSymbols, ranking));

    const result: RotationResult = {
      added,
      removed,
      kept,
      keptForTheirTrade,
      targetLimit: limit,
      skippedInsufficientKlines: [],
      skippedInsufficientCapital,
      skippedTrend: [],
      directionMode,
      ...market,
      timestamp: new Date(),
    };

    this.addToHistory(walletId, result);

    logBuffer.setContext({
      marketType,
      targetCount: limit,
      slotsAvailable,
      currentSymbols: Array.from(currentSymbols),
      optimalSymbols: optimalSymbols.slice(0, 10),
    });

    logBuffer.setResult({
      added,
      removed,
      kept: kept.length,
      skippedInsufficientKlines: [],
      skippedInsufficientCapital,
    });

    outputRotationResults(logBuffer.toResult());

    return result;
  }

  private addToHistory(walletId: string, result: RotationResult): void {
    const history = this.rotationHistory.get(walletId) ?? [];
    history.unshift(result);

    if (history.length > 100) {
      history.pop();
    }

    this.rotationHistory.set(walletId, history);
  }

  getRotationHistory(walletId: string, limit = 10): RotationResult[] {
    const history = this.rotationHistory.get(walletId) ?? [];
    return history.slice(0, limit);
  }

  async getRecommendedSymbols(
    marketType: MarketType,
    limit = 20,
    excludedSymbols: string[] = []
  ): Promise<SymbolScore[]> {
    const scoringService = getOpportunityScoringService();
    const scores = await scoringService.getSymbolScores(marketType, limit * 2);
    return scores
      .filter((s) => !excludedSymbols.includes(s.symbol))
      .slice(0, limit);
  }

  clearHistory(walletId: string): void {
    this.rotationHistory.delete(walletId);
    this.previousRankings.delete(walletId);
  }

  cleanupWallet(walletId: string): void {
    this.rotationHistory.delete(walletId);
    this.previousRankings.delete(walletId);
  }
}

let dynamicSymbolRotationService: DynamicSymbolRotationService | null = null;

export const getDynamicSymbolRotationService = (): DynamicSymbolRotationService => {
  dynamicSymbolRotationService ??= new DynamicSymbolRotationService();
  return dynamicSymbolRotationService;
};

