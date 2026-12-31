import { getKlineClose, type FilterResults, type Kline, type PositionSide } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

export type BtcCorrelationResult = NonNullable<FilterResults['btcCorrelation']>;
type BtcTrend = BtcCorrelationResult['btcTrend'];
type BtcStrength = BtcCorrelationResult['btcStrength'];
type RsiMomentum = BtcCorrelationResult['btcRsiMomentum'];

const EMA_PERIOD = 21;
const RSI_PERIOD = 14;
const RSI_MIDPOINT = 50;
const MIN_KLINES_REQUIRED = 30;
const NEUTRAL_SCORE = 50;
const HISTORY_KLINES = 31;

export const BTC_CORRELATION_FILTER = {
  EMA_PERIOD,
  RSI_PERIOD,
  MIN_KLINES_REQUIRED,
  BTC_PAIRS: ['BTCUSDT', 'BTCBUSD', 'BTCUSDC', 'BTCFDUSD'],
  SCORE_WEIGHTS: {
    emaPosition: 40,
    macdMomentum: 30,
    rsiMomentum: 20,
    rsiLevel: 10,
  },
  STRENGTH_THRESHOLDS: {
    STRONG_BULLISH: 70,
    BULLISH: 60,
    BEARISH: 40,
    STRONG_BEARISH: 30,
  },
  ASYMMETRIC_THRESHOLDS: {
    LONG_BLOCK_SCORE: 35,
    SHORT_BLOCK_SCORE: 65,
  },
} as const;

const RSI_MOMENTUM_SIGN: Record<RsiMomentum, number> = { RISING: 1, FALLING: -1, NEUTRAL: 0 };

export const isBtcPair = (symbol: string): boolean =>
  BTC_CORRELATION_FILTER.BTC_PAIRS.some((pair) => symbol === pair || symbol.startsWith(`${pair}_`));

const numberOrNull = (value: number | null | undefined): number | null =>
  value === null || value === undefined || isNaN(value) ? null : value;

interface BtcReadings {
  isPriceAboveEma: boolean;
  macdHistogram: number | null;
  rsi: number | null;
  rsiMomentum: RsiMomentum;
}

const correlationScoreOf = ({ isPriceAboveEma, macdHistogram, rsi, rsiMomentum }: BtcReadings): number => {
  const { emaPosition, macdMomentum, rsiMomentum: rsiMomentumWeight, rsiLevel } = BTC_CORRELATION_FILTER.SCORE_WEIGHTS;
  const swing = (isPriceAboveEma ? emaPosition : -emaPosition)
    + Math.sign(macdHistogram ?? 0) * macdMomentum
    + RSI_MOMENTUM_SIGN[rsiMomentum] * rsiMomentumWeight
    + Math.sign((rsi ?? RSI_MIDPOINT) - RSI_MIDPOINT) * rsiLevel;
  return Math.max(0, Math.min(100, NEUTRAL_SCORE + swing / 2));
};

const strengthOf = (score: number): BtcStrength => {
  const { STRONG_BULLISH, BULLISH, BEARISH, STRONG_BEARISH } = BTC_CORRELATION_FILTER.STRENGTH_THRESHOLDS;
  if (score >= STRONG_BULLISH || score <= STRONG_BEARISH) return 'STRONG';
  return score >= BULLISH || score <= BEARISH ? 'MODERATE' : 'WEAK';
};

const trendOf = (score: number): BtcTrend => {
  const { BULLISH, BEARISH } = BTC_CORRELATION_FILTER.STRENGTH_THRESHOLDS;
  if (score >= BULLISH) return 'BULLISH';
  return score <= BEARISH ? 'BEARISH' : 'NEUTRAL';
};

const rsiMomentumOf = (rsi: number | null, previousRsi: number | null): RsiMomentum => {
  if (rsi === null || previousRsi === null) return 'NEUTRAL';
  const change = rsi - previousRsi;
  if (change > 1) return 'RISING';
  return change < -1 ? 'FALLING' : 'NEUTRAL';
};

const neutralResult = (reason: string): BtcCorrelationResult => ({
  isAllowed: true,
  btcTrend: 'NEUTRAL',
  btcStrength: 'WEAK',
  btcEma21: null,
  btcPrice: null,
  btcMacdHistogram: null,
  btcRsi: null,
  btcRsiMomentum: 'NEUTRAL',
  isAltcoin: false,
  correlationScore: NEUTRAL_SCORE,
  reason,
});

const withoutData = (missing: string): BtcCorrelationResult => ({
  ...neutralResult(`No data: ${missing}`),
  isAllowed: false,
  isAltcoin: true,
});

interface Ema21Reading {
  price: number | null;
  ema21: number | null;
}

const ema21SeriesOf = (klines: Kline[]): Promise<(number | null)[]> =>
  latestIndicators.compute('ema', klines, { period: EMA_PERIOD });

const readEma21 = async (klines: Kline[]): Promise<Ema21Reading> => {
  const lastKline = klines.at(-1);
  if (!lastKline || klines.length < MIN_KLINES_REQUIRED) return { price: null, ema21: null };
  return { price: getKlineClose(lastKline), ema21: latestValueOf(await ema21SeriesOf(klines)) };
};

export interface Ema21TrendResult extends Ema21Reading {
  direction: BtcTrend;
}

export const getEma21Direction = async (klines: Kline[]): Promise<Ema21TrendResult> => {
  const { price, ema21 } = await readEma21(klines);
  if (price === null || ema21 === null) return { direction: 'NEUTRAL', price: null, ema21: null };
  return { direction: price > ema21 ? 'BULLISH' : 'BEARISH', price, ema21 };
};

export interface BtcTrendInfo {
  trend: BtcTrend;
  strength: BtcStrength;
  score: number;
  canLong: boolean;
  canShort: boolean;
  btcPrice: number | null;
  btcEma21: number | null;
}

const emaDistanceStrengthOf = (distancePercent: number): BtcStrength => {
  if (distancePercent >= 3) return 'STRONG';
  return distancePercent >= 1 ? 'MODERATE' : 'WEAK';
};

export const getBtcTrendEmaInfo = async (btcKlines: Kline[]): Promise<BtcTrendInfo> => {
  const { price: btcPrice, ema21: btcEma21 } = await readEma21(btcKlines);
  if (btcPrice === null || btcEma21 === null) {
    return { trend: 'NEUTRAL', strength: 'WEAK', score: NEUTRAL_SCORE, canLong: true, canShort: true, btcPrice, btcEma21 };
  }

  const isPriceAboveEma = btcPrice > btcEma21;
  const distancePercent = Math.abs(btcPrice - btcEma21) / btcEma21 * 100;
  const score = isPriceAboveEma
    ? Math.min(100, NEUTRAL_SCORE + distancePercent * 10)
    : Math.max(0, NEUTRAL_SCORE - distancePercent * 10);

  return {
    trend: isPriceAboveEma ? 'BULLISH' : 'BEARISH',
    strength: emaDistanceStrengthOf(distancePercent),
    score: Math.round(score),
    canLong: isPriceAboveEma,
    canShort: !isPriceAboveEma,
    btcPrice,
    btcEma21,
  };
};

interface BtcTrendHistoryPoint {
  timestamp: number;
  price: number;
  ema21: number;
}

export interface BtcTrendInfoWithHistory extends BtcTrendInfo {
  history: BtcTrendHistoryPoint[];
}

export const getBtcTrendEmaInfoWithHistory = async (btcKlines: Kline[]): Promise<BtcTrendInfoWithHistory> => {
  const trendInfo = await getBtcTrendEmaInfo(btcKlines);
  if (btcKlines.length < MIN_KLINES_REQUIRED) return { ...trendInfo, history: [] };

  const ema21Values = await ema21SeriesOf(btcKlines);
  const firstShown = Math.max(0, btcKlines.length - HISTORY_KLINES);
  const history = btcKlines.slice(firstShown).flatMap((kline, index) => {
    const ema21 = ema21Values[firstShown + index] ?? null;
    return ema21 === null ? [] : [{ timestamp: kline.openTime, price: getKlineClose(kline), ema21 }];
  });
  return { ...trendInfo, history };
};

const isBlockedByScore = (direction: PositionSide, score: number): boolean => {
  const { LONG_BLOCK_SCORE, SHORT_BLOCK_SCORE } = BTC_CORRELATION_FILTER.ASYMMETRIC_THRESHOLDS;
  return direction === 'LONG' ? score < LONG_BLOCK_SCORE : score > SHORT_BLOCK_SCORE;
};

export const checkBtcCorrelation = async (
  btcKlines: Kline[],
  direction: PositionSide,
  tradingSymbol: string,
): Promise<BtcCorrelationResult> => {
  if (isBtcPair(tradingSymbol)) return neutralResult('BTC pair - correlation filter not applicable');

  const lastKline = btcKlines.at(-1);
  if (!lastKline || btcKlines.length < MIN_KLINES_REQUIRED) {
    return withoutData(`insufficient BTC klines (${btcKlines.length} < ${MIN_KLINES_REQUIRED})`);
  }

  const [ema21Values, macd, rsiValues] = await Promise.all([
    ema21SeriesOf(btcKlines),
    latestIndicators.computeMulti('macd', btcKlines),
    latestIndicators.compute('rsi', btcKlines, { period: RSI_PERIOD }),
  ]);
  const btcPrice = getKlineClose(lastKline);
  const btcEma21 = latestValueOf(ema21Values);
  const btcMacdHistogram = numberOrNull(latestValueOf(macd['histogram']));
  const btcRsi = numberOrNull(latestValueOf(rsiValues));
  const btcRsiMomentum = rsiMomentumOf(btcRsi, numberOrNull(rsiValues[rsiValues.length - 2]));
  const readings = { btcEma21, btcPrice, btcMacdHistogram, btcRsi, btcRsiMomentum };
  if (btcEma21 === null) return { ...withoutData('BTC EMA calculation incomplete'), ...readings };

  const correlationScore = correlationScoreOf({
    isPriceAboveEma: btcPrice > btcEma21,
    macdHistogram: btcMacdHistogram,
    rsi: btcRsi,
    rsiMomentum: btcRsiMomentum,
  });
  const btcStrength = strengthOf(correlationScore);
  const btcTrend = trendOf(correlationScore);
  const isBlocked = isBlockedByScore(direction, correlationScore);
  const opposingTrend = direction === 'LONG' ? 'bearish' : 'bullish';

  return {
    ...readings,
    btcTrend,
    btcStrength,
    isAltcoin: true,
    correlationScore,
    isAllowed: !isBlocked,
    reason: isBlocked
      ? `${direction} blocked: BTC ${opposingTrend} (score: ${correlationScore}) - price (${btcPrice.toFixed(2)}) vs EMA21 (${btcEma21.toFixed(2)}), RSI ${btcRsiMomentum.toLowerCase()}`
      : `Trade allowed: BTC ${btcTrend.toLowerCase()} (score: ${correlationScore}, strength: ${btcStrength.toLowerCase()}) aligns with ${direction}`,
  };
};
