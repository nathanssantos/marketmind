import type { Kline, ScreenerIndicatorId } from '@marketmind/types';

import {
  calculateBollingerBands,
  calculateChoppiness,
  calculateCMF,
  calculateVolumeRatio,
} from '@marketmind/trading-core';

import { getIndicatorCatalog } from '../../constants/indicator-metadata';
import { PineIndicatorService, type MultiIndicatorType, type SingleIndicatorType } from '../pine/PineIndicatorService';
import { calculateReturnsCorrelation } from './returns-correlation';
import type { ScreenerExtraData, ScreenerTickerData } from './types';

type IndicatorParams = Record<string, number>;

interface EvaluationInput {
  klines: Kline[];
  params: IndicatorParams;
  ticker?: ScreenerTickerData;
  extra?: ScreenerExtraData;
}

type IndicatorValue = number | null;
type Evaluator = (input: EvaluationInput) => IndicatorValue | Promise<IndicatorValue>;

const pineService = new PineIndicatorService();

const DEFAULT_PARAMS = new Map(getIndicatorCatalog().map(({ id, defaultParams }) => [id, defaultParams]));

const lastValue = (values: IndicatorValue[] = []): IndicatorValue => values.filter((value) => value !== null).at(-1) ?? null;

const lastClose = (klines: Kline[]): IndicatorValue => {
  const last = klines.at(-1);
  return last ? parseFloat(last.close) : null;
};

const lastOfSeries = (type: SingleIndicatorType): Evaluator => async ({ klines, params }) =>
  lastValue(await pineService.compute(type, klines, params));

const valueAtLastCandle = (type: SingleIndicatorType): Evaluator => async ({ klines }) =>
  (await pineService.compute(type, klines)).at(-1) ?? null;

const lastOfOutput = (type: MultiIndicatorType, output: string): Evaluator => async ({ klines, params }) =>
  lastValue((await pineService.computeMulti(type, klines, params))[output]);

const withFixedParams = (evaluate: Evaluator): Evaluator => (input) => evaluate({ ...input, params: {} });

const bollingerBands = ({ klines, params: { period, stdDev } }: EvaluationInput): ReturnType<typeof calculateBollingerBands> =>
  calculateBollingerBands(klines, period, stdDev);

const KLINE_EVALUATORS: Partial<Record<ScreenerIndicatorId, Evaluator>> = {
  RSI: lastOfSeries('rsi'),
  ADX: lastOfOutput('dmi', 'adx'),
  EMA: lastOfSeries('ema'),
  SMA: lastOfSeries('sma'),
  MACD_HISTOGRAM: withFixedParams(lastOfOutput('macd', 'histogram')),
  MACD_SIGNAL: withFixedParams(lastOfOutput('macd', 'signal')),
  BOLLINGER_WIDTH: (input) => {
    const bands = bollingerBands(input);
    if (!bands || bands.middle === 0) return null;
    return (bands.upper - bands.lower) / bands.middle;
  },
  BOLLINGER_UPPER: (input) => bollingerBands(input)?.upper ?? null,
  BOLLINGER_LOWER: (input) => bollingerBands(input)?.lower ?? null,
  ATR: lastOfSeries('atr'),
  ATR_PERCENT: async (input) => {
    const atr = await lastOfSeries('atr')(input);
    const close = lastClose(input.klines);
    if (atr === null || close === null || close === 0) return null;
    return (atr / close) * 100;
  },
  STOCHASTIC_K: lastOfOutput('stoch', 'k'),
  STOCHASTIC_D: lastOfOutput('stoch', 'd'),
  CCI: lastOfSeries('cci'),
  MFI: lastOfSeries('mfi'),
  CMF: ({ klines, params: { period } }) => lastValue(calculateCMF(klines, period).values),
  OBV: valueAtLastCandle('obv'),
  VWAP: valueAtLastCandle('vwap'),
  ROC: lastOfSeries('roc'),
  WILLIAMS_R: lastOfSeries('wpr'),
  CHOPPINESS: ({ klines, params: { period } }) => calculateChoppiness(klines, period).values.at(-1) ?? null,
  TSI: withFixedParams(lastOfSeries('tsi')),
  SUPERTREND: lastOfOutput('supertrend', 'value'),
  PRICE_CLOSE: ({ klines }) => lastClose(klines),
  VOLUME_RATIO: ({ klines, params: { period } }) =>
    klines.length === 0 ? null : calculateVolumeRatio(klines, klines.length - 1, period),
  BTC_CORRELATION: ({ klines, params: { period }, extra }) =>
    extra?.btcKlines?.length ? calculateReturnsCorrelation(klines, extra.btcKlines, period) : null,
};

const TICKER_EVALUATORS: Partial<Record<ScreenerIndicatorId, Evaluator>> = {
  PRICE_CHANGE_24H: ({ ticker }) => ticker?.priceChange ?? null,
  PRICE_CHANGE_PERCENT_24H: ({ ticker }) => ticker?.priceChangePercent ?? null,
  VOLUME_24H: ({ ticker }) => ticker?.volume ?? null,
  QUOTE_VOLUME_24H: ({ ticker }) => ticker?.quoteVolume ?? null,
  MARKET_CAP_RANK: ({ extra }) => extra?.marketCapRank ?? null,
  FUNDING_RATE: ({ extra }) => extra?.fundingRate ?? null,
};

export const isTickerBasedIndicator = (id: ScreenerIndicatorId): boolean => id in TICKER_EVALUATORS;

export const evaluateScreenerIndicator = async (
  id: ScreenerIndicatorId,
  klines: Kline[],
  params: IndicatorParams = {},
  ticker?: ScreenerTickerData,
  extra?: ScreenerExtraData,
): Promise<IndicatorValue> => {
  const evaluate = TICKER_EVALUATORS[id] ?? KLINE_EVALUATORS[id];
  return evaluate ? evaluate({ klines, params: { ...DEFAULT_PARAMS.get(id), ...params }, ticker, extra }) : null;
};

export const evaluateScreenerIndicators = async (
  ids: ScreenerIndicatorId[],
  klines: Kline[],
  paramsById: Record<string, IndicatorParams | undefined>,
  ticker?: ScreenerTickerData,
  extra?: ScreenerExtraData,
): Promise<Record<string, IndicatorValue>> => {
  const values: Record<string, IndicatorValue> = {};
  for (const id of ids) values[id] = await evaluateScreenerIndicator(id, klines, paramsById[id], ticker, extra);
  return values;
};

export const evaluatePreviousScreenerIndicator = async (
  id: ScreenerIndicatorId,
  klines: Kline[],
  candlesBack: number,
  params?: IndicatorParams,
): Promise<IndicatorValue> => {
  if (klines.length <= candlesBack) return null;
  return evaluateScreenerIndicator(id, klines.slice(0, -candlesBack), params);
};
