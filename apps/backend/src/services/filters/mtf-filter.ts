import { getKlineClose, type HtfTrend, type TimeInterval, type Kline, type MtfFilterResult, type PositionSide } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

const EMA_SHORT_PERIOD = 50;
const EMA_LONG_PERIOD = 200;
const MIN_KLINES_FOR_EMA200 = EMA_LONG_PERIOD;

export type { MtfFilterResult };

const HTF_MAPPING: Record<string, TimeInterval> = {
  '1m': '15m',
  '3m': '15m',
  '5m': '1h',
  '15m': '4h',
  '30m': '4h',
  '1h': '4h',
  '2h': '4h',
  '4h': '1d',
  '6h': '1d',
  '8h': '1d',
  '12h': '1d',
  '1d': '1w',
  '3d': '1w',
  '1w': '1M',
};

export const getHigherTimeframe = (tradingInterval: string): TimeInterval | null =>
  HTF_MAPPING[tradingInterval] ?? null;

const htfTrendOf = (ema50: number, ema200: number): HtfTrend => {
  if (ema50 > ema200) return 'BULLISH';
  return ema50 < ema200 ? 'BEARISH' : 'NEUTRAL';
};

const OPPOSITE_TREND: Record<PositionSide, { trend: HtfTrend; comparison: string }> = {
  LONG: { trend: 'BEARISH', comparison: '<' },
  SHORT: { trend: 'BULLISH', comparison: '>' },
};

export const checkMtfCondition = async (
  htfKlines: Kline[],
  direction: PositionSide,
  htfInterval: string,
): Promise<MtfFilterResult> => {
  const withoutData = (missing: string): MtfFilterResult => ({
    isAllowed: false,
    htfTrend: 'NEUTRAL',
    htfInterval,
    ema50: null,
    ema200: null,
    price: null,
    goldenCross: false,
    deathCross: false,
    priceAboveEma50: false,
    priceAboveEma200: false,
    reason: `No data: ${missing}`,
  });
  const lastKline = htfKlines.at(-1);
  if (!lastKline || htfKlines.length < MIN_KLINES_FOR_EMA200) {
    return withoutData(`insufficient HTF klines (${htfKlines.length} < ${MIN_KLINES_FOR_EMA200})`);
  }

  const [ema50Values, ema200Values] = await Promise.all([
    latestIndicators.compute('ema', htfKlines, { period: EMA_SHORT_PERIOD }),
    latestIndicators.compute('ema', htfKlines, { period: EMA_LONG_PERIOD }),
  ]);
  const ema50 = latestValueOf(ema50Values);
  const ema200 = latestValueOf(ema200Values);
  const price = getKlineClose(lastKline);
  if (ema50 === null || ema200 === null) return { ...withoutData('HTF EMA calculation incomplete'), ema50, ema200, price };

  const htfTrend = htfTrendOf(ema50, ema200);
  const opposite = OPPOSITE_TREND[direction];
  const isAllowed = htfTrend !== opposite.trend;
  const verdict = `${direction} ${isAllowed ? 'allowed' : 'blocked'}: HTF (${htfInterval}) ${htfTrend.toLowerCase()}`;
  const averages = `EMA50 (${ema50.toFixed(2)}) ${isAllowed ? 'vs' : opposite.comparison} EMA200 (${ema200.toFixed(2)})`;

  return {
    isAllowed,
    htfTrend,
    htfInterval,
    ema50,
    ema200,
    price,
    goldenCross: ema50 > ema200,
    deathCross: ema50 < ema200,
    priceAboveEma50: price > ema50,
    priceAboveEma200: price > ema200,
    reason: `${verdict} - ${averages}, price ${price.toFixed(2)}`,
  };
};
