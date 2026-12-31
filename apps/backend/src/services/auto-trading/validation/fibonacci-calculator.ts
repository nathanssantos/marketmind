import { calculateFibonacciProjection, calculateTimeframeLookback } from '@marketmind/trading-core';
import type { FibLevel, FibonacciProjectionData, Kline, PositionSide, TimeInterval } from '@marketmind/types';
import { FILTER_THRESHOLDS } from '@marketmind/types';
import { PineIndicatorService } from '../../pine/PineIndicatorService';
import { log } from '../utils';

const { ADX_MIN, ADX_STRONG, ADX_VERY_STRONG } = FILTER_THRESHOLDS;
const MIN_KLINES_FOR_ADX = 35;
const SAME_LEVEL_TOLERANCE = 0.001;
const FIB_TARGET = { VERY_STRONG_TREND: 2, STRONG_TREND: 1.618, TREND: 1.382, WEAK_TREND: 1.272 } as const;

const targetLevelAt = (adx: number): number => {
  if (adx >= ADX_VERY_STRONG) return FIB_TARGET.VERY_STRONG_TREND;
  if (adx >= ADX_STRONG) return FIB_TARGET.STRONG_TREND;
  return adx >= ADX_MIN ? FIB_TARGET.TREND : FIB_TARGET.WEAK_TREND;
};

export const getAdxBasedFibonacciLevel = async (klines: Kline[], _direction: PositionSide): Promise<number> => {

  if (klines.length < MIN_KLINES_FOR_ADX) {
    log('! Insufficient klines for ADX calculation, using default level', {
      klinesCount: klines.length,
      required: MIN_KLINES_FOR_ADX,
    });
    return FIB_TARGET.WEAK_TREND;
  }

  const pineService = new PineIndicatorService();
  const dmiResult = await pineService.computeMulti('dmi', klines, { period: 14 });
  const adxArray = dmiResult['adx'] ?? [];
  const adx = adxArray[adxArray.length - 1];

  if (adx == null) {
    log('! ADX calculation returned null, using default level');
    return FIB_TARGET.WEAK_TREND;
  }

  const targetLevel = targetLevelAt(adx);

  log('> ADX-based Fibonacci level selected', {
    adx: adx.toFixed(2),
    targetLevel,
    thresholds: { ADX_MIN, ADX_STRONG, ADX_VERY_STRONG },
  });

  return targetLevel;
};

const describeSwing = ({ swingHigh, swingLow, range }: Partial<FibonacciProjectionData>): Record<string, number | undefined> => ({
  swingHigh: swingHigh?.price,
  swingLow: swingLow?.price,
  range,
});

interface FibonacciTargetRequest {
  klines: Kline[];
  direction: PositionSide;
  fibonacciTargetLevel?: FibLevel;
  interval?: string;
  swingRange?: 'extended' | 'nearest';
}

export const calculateFibonacciTakeProfit = async ({
  klines,
  direction,
  fibonacciTargetLevel = '2',
  interval = '4h',
  swingRange = 'nearest',
}: FibonacciTargetRequest): Promise<number | null> => {
  const currentIndex = klines.length - 1;
  const lookback = calculateTimeframeLookback(interval as TimeInterval);
  const projection = calculateFibonacciProjection(klines, currentIndex, lookback, direction, swingRange);

  if (!projection || projection.levels.length === 0) {
    log('! Fibonacci projection failed', {
      klinesCount: klines.length,
      currentIndex,
      direction,
      hasProjection: !!projection,
      levelsCount: projection?.levels.length ?? 0,
    });
    return null;
  }

  log('Fibonacci projection', {
    ...describeSwing(projection),
    direction,
    lookback,
    interval,
    swingRange,
  });

  const targetLevel = fibonacciTargetLevel === 'auto'
    ? await getAdxBasedFibonacciLevel(klines, direction)
    : parseFloat(fibonacciTargetLevel);

  const targetLevelData = projection.levels.find(
    (l) => Math.abs(l.level - targetLevel) < SAME_LEVEL_TOLERANCE
  );

  if (targetLevelData) {
    log('Fibonacci TP calculated', {
      targetLevel,
      targetPrice: targetLevelData.price,
    });
    return targetLevelData.price;
  }

  log('! Target level not found, using 161.8%', {
    targetLevel,
    availableLevels: projection.levels.map(l => l.level),
  });

  const level1618 = projection.levels.find((l) => Math.abs(l.level - FIB_TARGET.STRONG_TREND) < SAME_LEVEL_TOLERANCE);
  return level1618?.price ?? null;
};
