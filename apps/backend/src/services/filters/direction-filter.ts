import {
  getKlineClose,
  getKlineOpen,
  type DirectionFilterConfig,
  type DirectionFilterResult,
  type Kline,
  type MarketDirection,
  type PositionSide,
} from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

const EMA_PERIOD = 200;
const SLOPE_LOOKBACK = 20;
const MIN_KLINES_REQUIRED = EMA_PERIOD + SLOPE_LOOKBACK - 1;
const SLOPE_THRESHOLD = 0.001;

export type { DirectionFilterConfig, DirectionFilterResult };

const slopeOf = (emaValues: (number | null)[]): number | null => {
  const recent = emaValues.filter((value): value is number => value !== null && !isNaN(value)).slice(-SLOPE_LOOKBACK);
  const first = recent[0];
  const last = recent.at(-1);
  if (recent.length < SLOPE_LOOKBACK || !first || last === undefined) return null;
  return (last - first) / first;
};

const marketDirectionOf = (openPrice: number, closePrice: number, ema200: number, slope: number | null): MarketDirection => {
  const didCloseAbove = closePrice > ema200;
  const didCandleCross = openPrice > ema200 !== didCloseAbove;
  if (didCandleCross || closePrice === ema200) return 'NEUTRAL';
  if (didCloseAbove) return slope !== null && slope < -SLOPE_THRESHOLD ? 'NEUTRAL' : 'BULLISH';
  return slope !== null && slope > SLOPE_THRESHOLD ? 'NEUTRAL' : 'BEARISH';
};

const withoutData = (missing: string, currentPrice: number): DirectionFilterResult => ({
  isAllowed: false,
  direction: 'NEUTRAL',
  ema200: null,
  ema200Slope: null,
  currentPrice,
  priceVsEma200Percent: null,
  reason: `No data: ${missing}`,
});

const OPPOSITE_MARKET: Record<PositionSide, { market: MarketDirection; position: string }> = {
  LONG: { market: 'BEARISH', position: 'below' },
  SHORT: { market: 'BULLISH', position: 'above' },
};

export const checkDirectionFilter = async (
  klines: Kline[],
  tradeDirection: PositionSide,
  { enableLongInBearMarket = false, enableShortInBullMarket = false }: DirectionFilterConfig = {},
): Promise<DirectionFilterResult> => {
  const signal = klines.at(-1);
  const currentPrice = signal ? getKlineClose(signal) : 0;
  if (!signal || klines.length < MIN_KLINES_REQUIRED) {
    return withoutData(`insufficient klines (${klines.length} < ${MIN_KLINES_REQUIRED})`, currentPrice);
  }

  const emaValues = await latestIndicators.compute('ema', klines, { period: EMA_PERIOD });
  const ema200 = latestValueOf(emaValues);
  if (!ema200) return withoutData('EMA200 calculation incomplete', currentPrice);

  const ema200Slope = slopeOf(emaValues);
  const priceVsEma200Percent = ((currentPrice - ema200) / ema200) * 100;
  const direction = marketDirectionOf(getKlineOpen(signal), currentPrice, ema200, ema200Slope);
  const distance = `${priceVsEma200Percent.toFixed(1)}%`;
  const opposite = OPPOSITE_MARKET[tradeDirection];
  const isOverrideEnabled = tradeDirection === 'LONG' ? enableLongInBearMarket : enableShortInBullMarket;

  const verdictOf = (): Pick<DirectionFilterResult, 'isAllowed' | 'reason'> => {
    if (direction === 'NEUTRAL') {
      return {
        isAllowed: false,
        reason: `${tradeDirection} blocked: EMA200 crossover candle not yet confirmed (signal candle crossed EMA200, wait for one candle to open and close entirely above/below)`,
      };
    }
    if (direction !== opposite.market) {
      return { isAllowed: true, reason: `${tradeDirection} allowed: Market is ${direction} (price ${distance} vs EMA200)` };
    }
    return isOverrideEnabled
      ? { isAllowed: true, reason: `${tradeDirection} allowed in ${direction} market (override enabled). Price ${distance} vs EMA200` }
      : { isAllowed: false, reason: `${tradeDirection} blocked: Market is ${direction} (price ${distance} ${opposite.position} EMA200)` };
  };

  return { ...verdictOf(), direction, ema200, ema200Slope, currentPrice, priceVsEma200Percent };
};
