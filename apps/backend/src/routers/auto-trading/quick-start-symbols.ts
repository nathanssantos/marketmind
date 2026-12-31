import { AUTO_TRADING_CONFIG } from '@marketmind/types';
import { z } from 'zod';
import type { DatabaseType } from '../../db/client';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { getOpportunityScoringService } from '../../services/auto-trading/opportunity-scoring';
import { getTopSymbolsByVolume } from '../../services/binance/binance-exchange-info';
import { walletQueries } from '../../services/database/walletQueries';
import { getEma21Direction, type Ema21TrendResult } from '../../services/filters/btc-correlation-filter';
import { checkKlineAvailability } from '../../services/klines/kline-prefetch';
import { readLatestBtcKlines } from './btc-klines';
import { log, logApiTable, marked } from './log';
import { orderBudgetOf, readConfig } from './own-config';

const SCORED_SYMBOLS_PER_WATCHER = 10;
const SCORED_SYMBOLS_MAX = 200;
const BTC_TREND_KLINES = 100;
const BTC_TREND_MIN_KLINES = 30;

export const quickStartInput = z.object({
  walletId: z.string(),
  marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
  interval: z.string().default('30m'),
  limit: z.number().min(1).max(AUTO_TRADING_CONFIG.TARGET_COUNT.MAX).default(10),
  useBtcCorrelationFilter: z.boolean().default(true),
});

type QuickStartRequest = z.infer<typeof quickStartInput>;

interface QuickStart {
  db: DatabaseType;
  userId: string;
  request: QuickStartRequest;
}

interface QuickStartSymbols {
  symbols: string[];
  skippedInsufficientCapital: string[];
  skippedInsufficientKlines: string[];
  skippedTrend: { symbol: string; reason: string }[];
  orderValue: number;
  maxAffordableWatchers: number;
  btcTrend: { direction: Ema21TrendResult['direction']; isClearTrend: boolean; adx: number; strength: number; rsi: number } | null;
}

const readCandidates = async ({ marketType, limit }: QuickStartRequest): Promise<{ scoredCount: number; symbols: string[] }> => {
  const candidateCount = Math.min(limit * SCORED_SYMBOLS_PER_WATCHER, SCORED_SYMBOLS_MAX);
  const scores = await getOpportunityScoringService().getSymbolScores(marketType, candidateCount);
  if (scores.length > 0) return { scoredCount: scores.length, symbols: scores.map(({ symbol }) => symbol) };

  const symbols = await getTopSymbolsByVolume(marketType, candidateCount);
  logger.info({ count: symbols.length }, '[getFilteredSymbolsForQuickStart] Using top symbols by volume as fallback');
  return { scoredCount: 0, symbols };
};

const readBtcTrend = async ({ db, request: { interval } }: QuickStart): Promise<Ema21TrendResult | null> => {
  const btcKlines = await readLatestBtcKlines(db, { interval, limit: BTC_TREND_KLINES });
  if (btcKlines.length < BTC_TREND_MIN_KLINES) {
    logger.warn({ count: btcKlines.length }, '[getFilteredSymbolsForQuickStart] Insufficient BTC klines for trend analysis');
    return null;
  }

  const trend = await getEma21Direction(btcKlines);
  log('> BTC Correlation Filter - Trend', { direction: trend.direction, price: trend.price?.toFixed(2), ema21: trend.ema21?.toFixed(2) });
  return trend;
};

const splitByAvailableKlines = async (symbols: string[], { interval, marketType, limit }: QuickStartRequest): Promise<{ eligible: string[]; skipped: string[] }> => {
  const eligible: string[] = [];
  const skipped: string[] = [];
  for (const symbol of symbols) {
    const { hasSufficient } = await checkKlineAvailability({ symbol, interval, marketType, silent: true });
    (hasSufficient ? eligible : skipped).push(symbol);
    if (eligible.length >= limit * 2) break;
  }
  return { eligible, skipped };
};

export const selectSymbolsForQuickStart = async (quickStart: QuickStart): Promise<QuickStartSymbols> => {
  const { db, userId, request } = quickStart;
  const { walletId, marketType, interval, limit } = request;
  const wallet = await walletQueries.getByIdAndUser(walletId, userId);
  const orderBudget = orderBudgetOf(wallet, await readConfig(db, { walletId, userId }));

  const { scoredCount, symbols } = await readCandidates(request);
  const { orderValue, eligibleSymbols: affordable, excludedSymbols: skippedInsufficientCapital } =
    await getMinNotionalFilterService().affordableSymbols({ symbols, ...orderBudget, marketType });

  const btcTrend = request.useBtcCorrelationFilter ? await readBtcTrend(quickStart) : null;
  const affordableSymbols = new Set(affordable);
  const { eligible, skipped } = await splitByAvailableKlines(symbols.filter((symbol) => affordableSymbols.has(symbol)), request);

  logApiTable('getFilteredSymbolsForQuickStart', [
    ['Market Type', marketType],
    ['Interval', interval],
    ['Target Count', limit],
    ['Wallet Balance', `$${orderBudget.walletBalance.toFixed(2)}`],
    ['Total Scored', scoredCount],
    ['Eligible (Capital)', affordable.length],
    ['Skipped (Capital)', skippedInsufficientCapital.length],
    ['Skipped (Klines)', skipped.length],
    ['Final Symbols', eligible.length],
    ['Max Affordable', affordable.length],
    ['BTC Trend', btcTrend ? marked(btcTrend.direction) : 'N/A'],
  ]);

  return {
    symbols: eligible,
    skippedInsufficientCapital,
    skippedInsufficientKlines: skipped,
    skippedTrend: [],
    orderValue,
    maxAffordableWatchers: affordable.length,
    btcTrend: btcTrend ? { direction: btcTrend.direction, isClearTrend: true, adx: 0, strength: 0, rsi: 0 } : null,
  };
};
