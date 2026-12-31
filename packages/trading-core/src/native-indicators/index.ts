import type { Kline } from '@marketmind/types';
import { getKlineVolume } from '@marketmind/types';
import type { IndicatorParamValue } from '../indicators/types';

import { calculateAO } from './ao';
import { calculateAroon } from './aroon';
import { readCandleColumns } from './candleColumns';
import { calculateCMF } from './cmf';
import { calculateChoppiness } from './choppiness';
import { calculateDEMA } from './dema';
import { calculateDonchian } from './donchian';
import { calculateElderRay } from './elderRay';
import { calculateIchimoku } from './ichimoku';
import { calculateKlinger } from './klinger';
import { PINE_SERIES_IDS, computePineSeries, type PineSeriesId, type PineSeriesParams } from './pineSeries';
import { findPivotPoints } from './pivotDetection';
import { calculatePPO } from './ppo';
import { calculateStochRSI } from './stochRsi';
import { calculateTEMA } from './tema';
import { calculateUltimateOscillator } from './ultimateOscillator';
import { calculateVortex } from './vortex';
import { dailyVwapSeries, orCloseWithoutVolume, weeklyVwapSeries } from './vwap';

export * from './ao';
export * from './aroon';
export * from './atr';
export * from './bollingerBands';
export { candleColumnsOf, type CandleColumns } from './candleColumns';
export * from './choppiness';
export * from './cmf';
export * from './cumulativeRsi';
export * from './deltaVolume';
export * from './dema';
export * from './dmi';
export * from './donchian';
export * from './elderRay';
export * from './fibonacci';
export * from './floorPivots';
export * from './fundingRate';
export * from './fvg';
export * from './gapDetection';
export * from './halvingCycle';
export * from './ibs';
export * from './ichimoku';
export * from './klinger';
export * from './liquidations';
export * from './liquidityLevels';
export * from './massIndex';
export * from './nDayHighLow';
export * from './nr7';
export * from './openInterest';
export * from './percentB';
export * from './pineSeries';
export * from './pivotDetection';
export * from './ppo';
export * from './relativeStrength';
export { calculateRSI, type RSIResult } from './rsi';
export * from './sma';
export * from './stochRsi';
export { calculateSwingPoints, type SwingPoint, type SwingPointsResult } from './swingPoints';
export * from './tema';
export * from './ultimateOscillator';
export * from './volumeUtils';
export * from './vortex';

type NativeEvaluatorOutput = Record<string, (number | null)[]>;

export type NativeEvaluator = (
  klines: Kline[],
  params: Record<string, IndicatorParamValue>,
) => NativeEvaluatorOutput;

const numberFrom = (value: IndicatorParamValue | undefined): number | undefined => {
  if (typeof value !== 'number' && (typeof value !== 'string' || value === '')) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const numericParamsOf = (params: Record<string, IndicatorParamValue>): PineSeriesParams =>
  Object.fromEntries(
    Object.entries(params).flatMap(([name, value]) => {
      const parsed = numberFrom(value);
      return parsed === undefined ? [] : [[name, parsed]];
    }),
  );

type Evaluate = (klines: Kline[], params: PineSeriesParams) => NativeEvaluatorOutput;

const calculated = (evaluate: Evaluate): NativeEvaluator => (klines, params) => evaluate(klines, numericParamsOf(params));

const pineEvaluatorOf = (scriptId: PineSeriesId): NativeEvaluator =>
  calculated((klines, params) => computePineSeries(scriptId, klines, params));

export const NATIVE_SERIES_EVALUATORS: Record<string, NativeEvaluator> = {
  ...Object.fromEntries(PINE_SERIES_IDS.map((scriptId) => [scriptId, pineEvaluatorOf(scriptId)])),

  dema: calculated((klines, { period }) => ({ value: calculateDEMA(klines, period).values })),
  tema: calculated((klines, { period = 20 }) => ({ value: calculateTEMA(klines, period).values })),
  stochRsi: calculated((klines, { rsiPeriod, stochPeriod, kPeriod, dPeriod }) =>
    ({ ...calculateStochRSI(klines, rsiPeriod, stochPeriod, kPeriod, dPeriod) })),
  donchian: calculated((klines, { period }) => ({ ...calculateDonchian(klines, period) })),
  ppo: calculated((klines, { fastPeriod, slowPeriod, signalPeriod }) => {
    const { ppo: line, signal, histogram } = calculatePPO(klines, fastPeriod, slowPeriod, signalPeriod);
    return { line, signal, histogram };
  }),
  choppiness: calculated((klines, { period }) => ({ value: calculateChoppiness(klines, period).values })),
  volume: calculated((klines) => ({ value: klines.map(getKlineVolume) })),
  ao: calculated((klines, { fastPeriod, slowPeriod }) => ({ value: calculateAO(klines, fastPeriod, slowPeriod).values })),
  aroon: calculated((klines, { period }) => {
    const { aroonUp: up, aroonDown: down, oscillator } = calculateAroon(klines, period);
    return { up, down, oscillator };
  }),
  cmf: calculated((klines, { period }) => ({ value: calculateCMF(klines, period).values })),
  elderRay: calculated((klines, { period }) => ({ ...calculateElderRay(klines, period) })),
  klinger: calculated((klines, { fastPeriod, slowPeriod, signalPeriod }) =>
    ({ ...calculateKlinger(klines, fastPeriod, slowPeriod, signalPeriod) })),
  ultimateOsc: calculated((klines, { shortPeriod, midPeriod, longPeriod }) =>
    ({ value: calculateUltimateOscillator(klines, shortPeriod, midPeriod, longPeriod).values })),
  vortex: calculated((klines, { period }) => ({ ...calculateVortex(klines, period) })),
  dailyVwap: calculated((klines) => {
    const columns = readCandleColumns(klines);
    return { value: orCloseWithoutVolume(dailyVwapSeries(columns), columns) };
  }),
  weeklyVwap: calculated((klines) => {
    const columns = readCandleColumns(klines);
    return { value: orCloseWithoutVolume(weeklyVwapSeries(columns), columns) };
  }),
  ichimoku: calculated((klines, { tenkanPeriod, kijunPeriod, senkouPeriod }) =>
    ({ ...calculateIchimoku(klines, tenkanPeriod, kijunPeriod, senkouPeriod, kijunPeriod) })),
  pivotPoints: calculated((klines, { lookback, lookahead }) => {
    const pivotHigh = new Array<number | null>(klines.length).fill(null);
    const pivotLow = new Array<number | null>(klines.length).fill(null);
    for (const { index, price, type } of findPivotPoints(klines, lookback, lookahead)) {
      (type === 'high' ? pivotHigh : pivotLow)[index] = price;
    }
    return { pivotHigh, pivotLow };
  }),
};

export const getNativeSeriesEvaluator = (scriptId: string): NativeEvaluator | undefined =>
  NATIVE_SERIES_EVALUATORS[scriptId];
