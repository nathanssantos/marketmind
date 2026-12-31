import type { Kline, MarketType } from '@marketmind/types';
import { and, desc, eq } from 'drizzle-orm';
import { ADX_TREND, BTC_KLINE_QUERY, ROTATION_FILTERS } from '../../../constants';
import { db } from '../../../db';
import { klines } from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { mapDbKlinesReversed } from '../../../utils/kline-mapper';
import { checkAdxCondition } from '../../filters/adx-filter';
import { getEma21Direction } from '../../filters/btc-correlation-filter';
import { getAltcoinSeasonIndexService, type SeasonType } from '../../market-data/altcoin-season-index';
import { getBTCDominanceDataService } from '../../market-data/btc-dominance-data';
import { getOrderBookAnalyzerService, type OrderBookAnalysis } from '../../market-data/order-book-analyzer';
import type { RotationConfig } from '../dynamic-symbol-rotation';
import type { SymbolScore } from '../opportunity-scoring';

export interface RotationMarket {
  btcTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  btcDominance: number | undefined;
  btcAdx: number | undefined;
  isChoppyMarket: boolean;
  altcoinSeasonType: SeasonType | undefined;
  altcoinSeasonIndex: number | undefined;
  btcOrderBook: OrderBookAnalysis | undefined;
}

type DirectionMode = NonNullable<RotationConfig['directionMode']>;

const isBtc = ({ symbol }: SymbolScore): boolean => symbol === BTC_KLINE_QUERY.SYMBOL;

const weighScores = (scores: readonly SymbolScore[], weightOf: (score: SymbolScore) => number): void => {
  for (const score of scores) score.compositeScore *= weightOf(score);
};

const readBtcKlines = async ({ interval, marketType }: { interval: string; marketType: MarketType }): Promise<Kline[] | null> => {
  const rows = await db.query.klines.findMany({
    where: and(eq(klines.symbol, BTC_KLINE_QUERY.SYMBOL), eq(klines.interval, interval), eq(klines.marketType, marketType)),
    orderBy: [desc(klines.openTime)],
    limit: BTC_KLINE_QUERY.LIMIT,
  });
  return rows.length >= ROTATION_FILTERS.MIN_BTC_KLINES ? mapDbKlinesReversed(rows) : null;
};

const readBtcTrend = async (btcKlines: Kline[]): Promise<RotationMarket['btcTrend']> => {
  const { direction, price, ema21 } = await getEma21Direction(btcKlines);
  logger.info({
    btcTrend: direction,
    btcPrice: price?.toFixed(2),
    btcEma21: ema21?.toFixed(2),
  }, '[DynamicRotation] BTC Correlation Filter - Trend');
  return direction;
};

const adjustToBtcDominance = async (scores: SymbolScore[], config: RotationConfig): Promise<number | undefined> => {
  const btcDominance = (await getBTCDominanceDataService().getBTCDominance())?.btcDominance;
  const threshold = config.btcDominanceThreshold ?? ROTATION_FILTERS.BTC_DOMINANCE_THRESHOLD;

  if (btcDominance && btcDominance > threshold) {
    weighScores(scores, (score) => (isBtc(score) ? ROTATION_FILTERS.BTC_DOMINANCE_BTC_BONUS : ROTATION_FILTERS.BTC_DOMINANCE_ALT_PENALTY));
    logger.info({
      btcDominance: btcDominance.toFixed(1),
      threshold,
    }, '[DynamicRotation] BTC Dominance high - adjusting scores');
  }
  return btcDominance;
};

const adjustToTrendStrength = async (scores: SymbolScore[], btcKlines: Kline[], config: RotationConfig): Promise<Pick<RotationMarket, 'btcAdx' | 'isChoppyMarket'>> => {
  const { adx } = await checkAdxCondition(btcKlines, 'LONG');
  const btcAdx = adx ?? undefined;
  const adxThreshold = config.adxMinThreshold ?? ADX_TREND.CHOPPY_MARKET_THRESHOLD;
  const isChoppyMarket = btcAdx !== undefined && btcAdx < adxThreshold;
  if (isChoppyMarket) weighScores(scores, () => ROTATION_FILTERS.CHOPPY_MARKET_PENALTY);

  logger.info(
    { btcAdx: btcAdx?.toFixed(2), adxThreshold, isChoppyMarket },
    isChoppyMarket
      ? '[DynamicRotation] Market is choppy (low ADX) - penalizing scores'
      : '[DynamicRotation] ADX Trend Strength check passed'
  );
  return { btcAdx, isChoppyMarket };
};

const SEASON_WEIGHTS: Record<SeasonType, { btc: number; alt: number; note: string }> = {
  BTC_SEASON: {
    btc: ROTATION_FILTERS.BTC_SEASON_BTC_BONUS,
    alt: ROTATION_FILTERS.BTC_SEASON_ALT_PENALTY,
    note: '[DynamicRotation] BTC Season - adjusting scores',
  },
  ALT_SEASON: { btc: ROTATION_FILTERS.ALT_SEASON_BTC_PENALTY, alt: 1, note: '[DynamicRotation] Alt Season - penalizing BTC score' },
  NEUTRAL: { btc: 1, alt: 1, note: '[DynamicRotation] Neutral season - no adjustments' },
};

const adjustToSeason = async (scores: SymbolScore[], { marketType }: RotationConfig): Promise<Pick<RotationMarket, 'altcoinSeasonType' | 'altcoinSeasonIndex'>> => {
  const { seasonType, altSeasonIndex } = await getAltcoinSeasonIndexService().getAltcoinSeasonIndex({ marketType });
  const { btc, alt, note } = SEASON_WEIGHTS[seasonType];
  weighScores(scores, (score) => (isBtc(score) ? btc : alt));
  logger.info({ seasonType, altSeasonIndex: altSeasonIndex.toFixed(1) }, note);
  return { altcoinSeasonType: seasonType, altcoinSeasonIndex: altSeasonIndex };
};

const adjustToOrderBook = async (scores: SymbolScore[], config: RotationConfig): Promise<OrderBookAnalysis> => {
  const orderBook = await getOrderBookAnalyzerService().getOrderBookAnalysis(BTC_KLINE_QUERY.SYMBOL, config.marketType);
  const { pressure, imbalanceRatio, askWalls, bidWalls } = orderBook;
  const minRatio = config.minImbalanceRatio ?? ROTATION_FILTERS.MIN_ORDER_BOOK_IMBALANCE;

  if (pressure === 'SELLING' && imbalanceRatio < minRatio) {
    weighScores(scores, () => ROTATION_FILTERS.SELLING_PRESSURE_PENALTY);
    logger.info({ pressure, imbalanceRatio: imbalanceRatio.toFixed(2), minRatio }, '[DynamicRotation] Strong selling pressure - penalizing scores');
  } else if (askWalls.length > bidWalls.length * ROTATION_FILTERS.ASK_WALL_RATIO_THRESHOLD) {
    weighScores(scores, () => ROTATION_FILTERS.ASK_WALL_PENALTY);
    logger.info({ askWalls: askWalls.length, bidWalls: bidWalls.length }, '[DynamicRotation] Significant ask walls detected - penalizing scores');
  } else {
    logger.info({
      pressure,
      imbalanceRatio: imbalanceRatio.toFixed(2),
      bidWalls: bidWalls.length,
      askWalls: askWalls.length,
    }, '[DynamicRotation] Order book analysis - no adjustments needed');
  }
  return orderBook;
};

export const adjustScoresToTheMarket = async (scores: SymbolScore[], config: RotationConfig): Promise<RotationMarket> => {
  const btcKlinesReaders = [config.useBtcCorrelationFilter, config.useAdxTrendStrength];
  const btcKlines = btcKlinesReaders.some(Boolean) ? await readBtcKlines(config) : null;
  const canReadTrendStrength = config.useAdxTrendStrength && btcKlines && btcKlines.length >= ADX_TREND.MIN_KLINES_REQUIRED;

  const btcTrend = config.useBtcCorrelationFilter && btcKlines ? await readBtcTrend(btcKlines) : 'NEUTRAL';
  const btcDominance = config.useBtcDominanceCheck ? await adjustToBtcDominance(scores, config) : undefined;
  const trendStrength = canReadTrendStrength
    ? await adjustToTrendStrength(scores, btcKlines, config)
    : { btcAdx: undefined, isChoppyMarket: false };
  const season = config.useAltcoinSeasonIndex
    ? await adjustToSeason(scores, config)
    : { altcoinSeasonType: undefined, altcoinSeasonIndex: undefined };
  const btcOrderBook = config.useOrderBookAnalysis ? await adjustToOrderBook(scores, config) : undefined;

  return { btcTrend, btcDominance, ...trendStrength, ...season, btcOrderBook };
};

const directionWeight = (changeInFavour: number): number => {
  if (changeInFavour > 0) return ROTATION_FILTERS.DIRECTION_BONUS;
  return changeInFavour < 0 ? ROTATION_FILTERS.DIRECTION_PENALTY : 1;
};

export const adjustScoresToTheDirection = (scores: SymbolScore[], directionMode: DirectionMode = 'auto'): DirectionMode => {
  if (directionMode !== 'auto') {
    const sign = directionMode === 'long_only' ? 1 : -1;
    weighScores(scores, ({ rawData }) => directionWeight(sign * rawData.priceChange24h));
  }
  return directionMode;
};
