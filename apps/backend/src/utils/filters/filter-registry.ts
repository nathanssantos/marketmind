import {
  INTERVAL_MS,
  type BaseFilterResult,
  type ExchangeId,
  type FilterResults,
  type Interval,
  type Kline,
  type MarketType,
  type PositionSide,
  type TimeInterval,
} from '@marketmind/types';
import { calculateConfluenceScore } from '../confluence-scoring';
import type { VolumeFilterConfig } from './volume-filter';
import { checkAdxCondition } from './adx-filter';
import { checkBtcCorrelation, isBtcPair } from './btc-correlation-filter';
import { checkBollingerSqueezeCondition } from './bollinger-squeeze-filter';
import { checkChoppinessCondition } from './choppiness-filter';
import { checkDirectionFilter } from './direction-filter';
import { EXTERNAL_KLINES_NEEDED, klinesClosedBy } from './external-klines';
import { checkFundingRate } from './funding-filter';
import { checkMarketRegime } from './market-regime-filter';
import { checkMomentumTiming } from './momentum-timing-filter';
import { checkMtfCondition, getHigherTimeframe } from './mtf-filter';
import { checkSessionCondition } from './session-filter';
import { checkStochasticCondition } from './stochastic-filter';
import { getOneStepAboveTimeframe } from './stochastic-htf-filter';
import { checkStochasticRecoveryCondition } from './stochastic-recovery-filter';
import { checkSupertrendCondition } from './supertrend-filter';
import { checkTrendCondition } from './trend-filter';
import { checkVolumeCondition } from './volume-filter';
import { checkVwapCondition } from './vwap-filter';

const PERCENT = 100;
const LAST_CANDLE_MS = 1;

export interface FilterParam {
  key: string;
  default: number | boolean | string;
  parseFromDb?: boolean;
}

export interface EntryFilterConfig {
  useStochasticFilter?: boolean;
  useStochasticRecoveryFilter?: boolean;
  useStochasticHtfFilter?: boolean;
  useStochasticRecoveryHtfFilter?: boolean;
  useMomentumTimingFilter?: boolean;
  useAdxFilter?: boolean;
  useTrendFilter?: boolean;
  useMtfFilter?: boolean;
  useBtcCorrelationFilter?: boolean;
  btcCorrelationTurnedOn?: boolean;
  directionMode?: 'auto' | 'long_only' | 'short_only';
  onlyLong?: boolean;
  useMarketRegimeFilter?: boolean;
  useFundingFilter?: boolean;
  useDirectionFilter?: boolean;
  enableLongInBearMarket?: boolean;
  enableShortInBullMarket?: boolean;
  useVolumeFilter?: boolean;
  volumeFilterConfig?: VolumeFilterConfig;
  useConfluenceScoring?: boolean;
  confluenceMinScore?: number;
  useChoppinessFilter?: boolean;
  choppinessThresholdHigh?: number;
  choppinessThresholdLow?: number;
  choppinessPeriod?: number;
  useSessionFilter?: boolean;
  sessionStartUtc?: number;
  sessionEndUtc?: number;
  useBollingerSqueezeFilter?: boolean;
  bollingerSqueezeThreshold?: number;
  bollingerSqueezePeriod?: number;
  bollingerSqueezeStdDev?: number;
  useVwapFilter?: boolean;
  useSuperTrendFilter?: boolean;
  superTrendPeriod?: number;
  superTrendMultiplier?: number;
}

export interface EntryFilterSources {
  getBtcKlines: () => Promise<Kline[]>;
  getHigherKlines: (interval: Interval) => Promise<Kline[]>;
  getFundingRate?: () => Promise<number | null>;
}

export interface EntryFilterContext {
  config: EntryFilterConfig;
  klines: Kline[];
  signal: Kline;
  direction: PositionSide;
  setupType: string;
  symbol: string;
  interval: string;
  marketType: MarketType;
  exchange?: ExchangeId;
  sources: EntryFilterSources;
  results: FilterResults;
}

export interface EntryFilterVerdict extends BaseFilterResult {
  shownValue?: string;
  details?: Record<string, string | number | boolean | null>;
  results?: Partial<FilterResults>;
}

export interface FilterDef {
  id: string;
  enableKey: keyof EntryFilterConfig;
  displayName: string;
  statsKey: string;
  params: FilterParam[];
  isTurnedOn?: (config: EntryFilterConfig) => boolean;
  notApplicableReason?: (context: EntryFilterContext) => string | null;
  run: (context: EntryFilterContext) => Promise<EntryFilterVerdict>;
}

const NOT_AVAILABLE = 'N/A';
const formatFixed = (value: number | null | undefined, digits: number): string => value?.toFixed(digits) ?? NOT_AVAILABLE;

const verdictOf = ({ isAllowed, reason }: BaseFilterResult): BaseFilterResult => ({ isAllowed, reason });

const higherKlinesAtSignal = async ({ sources, signal }: EntryFilterContext, higherInterval: Interval): Promise<Kline[]> =>
  klinesClosedBy(await sources.getHigherKlines(higherInterval), { closeTime: signal.closeTime, limit: EXTERNAL_KLINES_NEEDED });

const singleDirectionOnly = ({ config }: EntryFilterContext): string | null => {
  if (config.directionMode === 'long_only' || config.onlyLong) return 'only longs are allowed';
  return config.directionMode === 'short_only' ? 'only shorts are allowed' : null;
};

const onlyBelow = (firstIntervalLeftOut: TimeInterval, reason: string) => ({ interval }: EntryFilterContext): string | null =>
  INTERVAL_MS[interval as TimeInterval] >= INTERVAL_MS[firstIntervalLeftOut] ? reason : null;

const cryptoOnly = ({ exchange }: EntryFilterContext): string | null =>
  exchange === 'INTERACTIVE_BROKERS' ? 'only crypto follows it' : null;

export const FILTER_REGISTRY: FilterDef[] = [
  {
    id: 'session',
    enableKey: 'useSessionFilter',
    displayName: 'Session',
    statsKey: 'skippedSession',
    params: [
      { key: 'sessionStartUtc', default: 13 },
      { key: 'sessionEndUtc', default: 16 },
    ],
    notApplicableReason: onlyBelow('4h', 'a candle of four hours or more does not belong to one session'),
    run: ({ config, signal }) =>
      Promise.resolve(checkSessionCondition(signal.closeTime + LAST_CANDLE_MS, config.sessionStartUtc, config.sessionEndUtc)),
  },
  {
    id: 'trend',
    enableKey: 'useTrendFilter',
    displayName: 'Trend (EMA21)',
    statsKey: 'skippedTrend',
    params: [],
    run: async ({ klines, direction }) => {
      const trend = await checkTrendCondition(klines, direction);
      return {
        ...verdictOf(trend),
        details: { price: formatFixed(trend.price, 2), ema21: formatFixed(trend.ema21, 2) },
        results: { trendAllowed: trend.isAllowed },
      };
    },
  },
  {
    id: 'direction',
    enableKey: 'useDirectionFilter',
    displayName: 'Direction (EMA200)',
    statsKey: 'skippedDirection',
    params: [
      { key: 'enableLongInBearMarket', default: false },
      { key: 'enableShortInBullMarket', default: false },
    ],
    run: ({ klines, direction, config }) =>
      checkDirectionFilter(klines, direction, {
        enableLongInBearMarket: config.enableLongInBearMarket,
        enableShortInBullMarket: config.enableShortInBullMarket,
      }),
  },
  {
    id: 'adx',
    enableKey: 'useAdxFilter',
    displayName: 'ADX',
    statsKey: 'skippedAdx',
    params: [],
    run: ({ klines, direction }) => checkAdxCondition(klines, direction),
  },
  {
    id: 'marketRegime',
    enableKey: 'useMarketRegimeFilter',
    displayName: 'Market Regime',
    statsKey: 'skippedMarketRegime',
    params: [],
    run: async ({ klines, setupType }) => {
      const marketRegime = await checkMarketRegime(klines, setupType);
      return {
        ...verdictOf(marketRegime),
        shownValue: `${marketRegime.regime} (ADX ${formatFixed(marketRegime.adx, 1)})`,
        results: { marketRegime, adxValue: marketRegime.adx },
      };
    },
  },
  {
    id: 'volume',
    enableKey: 'useVolumeFilter',
    displayName: 'Volume',
    statsKey: 'skippedVolume',
    params: [],
    run: async ({ klines, direction, setupType, config }) => {
      const volume = await checkVolumeCondition(klines, direction, setupType, config.volumeFilterConfig);
      return { ...verdictOf(volume), shownValue: `${formatFixed(volume.volumeRatio, 2)}x`, results: { volume } };
    },
  },
  {
    id: 'choppiness',
    enableKey: 'useChoppinessFilter',
    displayName: 'Choppiness',
    statsKey: 'skippedChoppiness',
    params: [
      { key: 'choppinessThresholdHigh', default: 61.8, parseFromDb: true },
      { key: 'choppinessThresholdLow', default: 38.2, parseFromDb: true },
      { key: 'choppinessPeriod', default: 14 },
    ],
    run: ({ klines, config }) =>
      checkChoppinessCondition(
        klines, config.choppinessThresholdHigh, config.choppinessThresholdLow, config.choppinessPeriod,
      ),
  },
  {
    id: 'supertrend',
    enableKey: 'useSuperTrendFilter',
    displayName: 'SuperTrend',
    statsKey: 'skippedSupertrend',
    params: [
      { key: 'superTrendPeriod', default: 10 },
      { key: 'superTrendMultiplier', default: 3.0, parseFromDb: true },
    ],
    run: ({ klines, direction, config }) =>
      checkSupertrendCondition(klines, direction, config.superTrendPeriod, config.superTrendMultiplier),
  },
  {
    id: 'vwap',
    enableKey: 'useVwapFilter',
    displayName: 'VWAP',
    statsKey: 'skippedVwap',
    params: [],
    notApplicableReason: onlyBelow('1d', 'a candle of a day or more is its own daily VWAP'),
    run: ({ klines, direction }) => checkVwapCondition(klines, direction),
  },
  {
    id: 'bollingerSqueeze',
    enableKey: 'useBollingerSqueezeFilter',
    displayName: 'Bollinger Squeeze',
    statsKey: 'skippedBollingerSqueeze',
    params: [
      { key: 'bollingerSqueezeThreshold', default: 0.1, parseFromDb: true },
      { key: 'bollingerSqueezePeriod', default: 20 },
      { key: 'bollingerSqueezeStdDev', default: 2.0, parseFromDb: true },
    ],
    run: ({ klines, config }) =>
      checkBollingerSqueezeCondition(
        klines, config.bollingerSqueezeThreshold, config.bollingerSqueezePeriod, config.bollingerSqueezeStdDev,
      ),
  },
  {
    id: 'momentum',
    enableKey: 'useMomentumTimingFilter',
    displayName: 'Momentum',
    statsKey: 'skippedMomentumTiming',
    params: [],
    run: ({ klines, direction, setupType }) => checkMomentumTiming(klines, direction, setupType),
  },
  {
    id: 'stochastic',
    enableKey: 'useStochasticFilter',
    displayName: 'Stochastic',
    statsKey: 'skippedStochastic',
    params: [],
    run: ({ klines, direction }) => checkStochasticCondition(klines, direction),
  },
  {
    id: 'stochasticRecovery',
    enableKey: 'useStochasticRecoveryFilter',
    displayName: 'Stochastic Recovery',
    statsKey: 'skippedStochasticRecovery',
    params: [],
    run: ({ klines, direction }) => checkStochasticRecoveryCondition(klines, direction),
  },
  {
    id: 'stochasticHtf',
    enableKey: 'useStochasticHtfFilter',
    displayName: 'HTF Stochastic',
    statsKey: 'skippedStochasticHtf',
    params: [],
    run: async (context) => {
      const higherInterval = getOneStepAboveTimeframe(context.interval);
      if (!higherInterval) return { isAllowed: false, reason: `No data: no timeframe above ${context.interval}` };
      const higherKlines = await higherKlinesAtSignal(context, higherInterval);
      const stochastic = await checkStochasticCondition(higherKlines, context.direction);
      return { ...verdictOf(stochastic), details: { k: formatFixed(stochastic.currentK, 1), higherInterval } };
    },
  },
  {
    id: 'stochasticRecoveryHtf',
    enableKey: 'useStochasticRecoveryHtfFilter',
    displayName: 'HTF Stochastic Recovery',
    statsKey: 'skippedStochasticRecoveryHtf',
    params: [],
    run: async (context) => {
      const higherInterval = getOneStepAboveTimeframe(context.interval);
      if (!higherInterval) return { isAllowed: false, reason: `No data: no timeframe above ${context.interval}` };
      const higherKlines = await higherKlinesAtSignal(context, higherInterval);
      const stochastic = await checkStochasticRecoveryCondition(higherKlines, context.direction);
      return { ...verdictOf(stochastic), details: { k: formatFixed(stochastic.currentK, 1), higherInterval } };
    },
  },
  {
    id: 'mtf',
    enableKey: 'useMtfFilter',
    displayName: 'MTF Trend',
    statsKey: 'skippedMtf',
    params: [],
    run: async (context) => {
      const higherInterval = getHigherTimeframe(context.interval);
      if (!higherInterval) return { isAllowed: false, reason: `No data: no timeframe above ${context.interval}` };
      const higherKlines = await higherKlinesAtSignal(context, higherInterval);
      const mtf = await checkMtfCondition(higherKlines, context.direction, higherInterval);
      return { ...verdictOf(mtf), shownValue: mtf.htfTrend, details: { higherInterval }, results: { mtf } };
    },
  },
  {
    id: 'btcCorrelation',
    enableKey: 'useBtcCorrelationFilter',
    displayName: 'BTC Correlation',
    statsKey: 'skippedBtcCorrelation',
    params: [],
    isTurnedOn: ({ useBtcCorrelationFilter, btcCorrelationTurnedOn }) => Boolean(useBtcCorrelationFilter) || Boolean(btcCorrelationTurnedOn),
    notApplicableReason: (context) =>
      cryptoOnly(context)
      ?? (isBtcPair(context.symbol) ? `${context.symbol} is BTC itself` : null)
      ?? singleDirectionOnly(context),
    run: async ({ direction, symbol, signal, sources }) => {
      const btcKlines = klinesClosedBy(await sources.getBtcKlines(), { closeTime: signal.closeTime, limit: EXTERNAL_KLINES_NEEDED });
      const btcCorrelation = await checkBtcCorrelation(btcKlines, direction, symbol);
      return { ...verdictOf(btcCorrelation), shownValue: btcCorrelation.btcTrend, results: { btcCorrelation } };
    },
  },
  {
    id: 'funding',
    enableKey: 'useFundingFilter',
    displayName: 'Funding Rate',
    statsKey: 'skippedFunding',
    params: [],
    notApplicableReason: (context) => {
      if (context.marketType !== 'FUTURES') return `${context.marketType} pays no funding`;
      if (!context.sources.getFundingRate) return 'backtests carry no funding history';
      return cryptoOnly(context);
    },
    run: async ({ direction, sources }) => {
      const ratePercent = await sources.getFundingRate?.().catch(() => null) ?? null;
      const fundingRate = checkFundingRate(ratePercent === null ? null : ratePercent / PERCENT, direction);
      return { ...verdictOf(fundingRate), shownValue: `${formatFixed(ratePercent, 4)}%`, results: { fundingRate } };
    },
  },
  {
    id: 'confluence',
    enableKey: 'useConfluenceScoring',
    displayName: 'Confluence',
    statsKey: 'skippedConfluence',
    params: [
      { key: 'confluenceMinScore', default: 60 },
    ],
    run: ({ config, results, direction }) => {
      const confluence = calculateConfluenceScore(results, { direction, minimumPercent: config.confluenceMinScore });
      return Promise.resolve({ ...verdictOf(confluence), shownValue: `${confluence.scorePercent}%` });
    },
  },
];

export const createFilterStatsInit = (): Record<string, number> =>
  Object.fromEntries(FILTER_REGISTRY.map(f => [f.statsKey, 0]));

export const createDisabledFilterConfig = (): Record<string, unknown> => {
  const config: Record<string, unknown> = {};
  for (const f of FILTER_REGISTRY) {
    config[f.enableKey] = false;
    for (const p of f.params) config[p.key] = p.default;
  }
  return config;
};

export const buildFilterConfigFromDb = (
  dbConfig: Record<string, unknown>,
): Record<string, unknown> => {
  const config: Record<string, unknown> = {
    directionMode: dbConfig['directionMode'],
    btcCorrelationTurnedOn: dbConfig['useBtcCorrelationFilter'],
  };
  for (const f of FILTER_REGISTRY) {
    config[f.enableKey] = dbConfig[f.enableKey];
    for (const p of f.params) {
      const raw = dbConfig[p.key];
      config[p.key] = p.parseFromDb && typeof raw === 'string'
        ? parseFloat(raw) : raw ?? p.default;
    }
  }
  return config;
};

export const applyFilterDefaults = (
  config: Record<string, unknown>,
  defaults: Record<string, unknown>,
): Record<string, unknown> => {
  const result = { ...config };
  for (const f of FILTER_REGISTRY) {
    result[f.enableKey] ??= defaults[f.enableKey] ?? false;
    for (const p of f.params) {
      result[p.key] ??= defaults[p.key] ?? p.default;
    }
  }
  return result;
};

export const applyFilterInputToUpdate = (
  input: Record<string, unknown>,
  updateData: Record<string, unknown>,
): void => {
  for (const f of FILTER_REGISTRY) {
    if (input[f.enableKey] !== undefined) updateData[f.enableKey] = input[f.enableKey];
    for (const p of f.params) {
      if (input[p.key] !== undefined) updateData[p.key] = input[p.key];
    }
  }
};
