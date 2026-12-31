
export type IndicatorType =
  | 'sma'
  | 'ema'
  | 'rsi'
  | 'macd'
  | 'bollingerBands'
  | 'atr'
  | 'stochastic'
  | 'stochRsi'
  | 'vwap'
  | 'pivotPoints'
  | 'adx'
  | 'obv'
  | 'williamsR'
  | 'cci'
  | 'mfi'
  | 'donchian'
  | 'keltner'
  | 'supertrend'
  | 'ibs'
  | 'percentB'
  | 'cumulativeRsi'
  | 'nDayHighLow'
  | 'nr7'
  | 'roc'
  | 'dema'
  | 'tema'
  | 'wma'
  | 'hma'
  | 'cmo'
  | 'ao'
  | 'ppo'
  | 'tsi'
  | 'ultimateOscillator'
  | 'aroon'
  | 'dmi'
  | 'vortex'
  | 'parabolicSar'
  | 'massIndex'
  | 'cmf'
  | 'klinger'
  | 'elderRay'
  | 'deltaVolume'
  | 'swingPoints'
  | 'fvg'
  | 'gapDetection'
  | 'fibonacci'
  | 'floorPivots'
  | 'liquidityLevels'
  | 'ichimoku'
  | 'halvingCycle'
  | 'fundingRate'
  | 'openInterest'
  | 'liquidations'
  | 'btcDominance'
  | 'relativeStrength'
  | 'highest'
  | 'lowest';

type PriceSource = 'open' | 'high' | 'low' | 'close' | 'volume';

export interface IndicatorDefinition {
  type: IndicatorType;
  params: Record<string, number | string>; // string for "$paramName" references
  source?: PriceSource;
}

export interface ComputedIndicator {
  type: IndicatorType;
  values: (number | null)[] | Record<string, (number | null)[]>;
}

export type ComputedIndicators = Record<string, ComputedIndicator>;






















import type { SetupVolumeType, SetupStrategyType, SetupMomentumType } from './filters';

export type { SetupVolumeType, SetupStrategyType, SetupMomentumType };



























