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
import { calculateConfluenceScore } from '../../utils/confluence-scoring';
import type { VolumeFilterConfig } from './volume-filter';
import { checkAdxCondition } from './adx-filter';
import { checkBtcCorrelation, isBtcPair } from './btc-correlation-filter';
import { checkBollingerSqueezeCondition } from './bollinger-squeeze-filter';
import { checkChoppinessCondition } from './choppiness-filter';
import { checkDirectionFilter } from './direction-filter';
import { checkFundingRate } from './funding-filter';
import { checkFvgCondition } from './fvg-filter';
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
const DEFAULT_FVG_PROXIMITY_PERCENT = 0.5;
const LAST_CANDLE_MS = 1;

interface FilterParam {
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
  useFvgFilter?: boolean;
  fvgFilterProximityPercent?: number;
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
  isProfileOnly?: true;
  notApplicableReason?: (context: EntryFilterContext) => string | null;
  run: (context: EntryFilterContext) => Promise<EntryFilterVerdict>;
}

const NOT_AVAILABLE = 'N/A';
const formatFixed = (value: number | null | undefined, digits: number): string => value?.toFixed(digits) ?? NOT_AVAILABLE;

const verdictOf = ({ isAllowed, reason }: BaseFilterResult): BaseFilterResult => ({ isAllowed, reason });

const singleDirectionOnly = ({ config }: EntryFilterContext): string | null => {
  if (config.directionMode === 'long_only' || config.onlyLong) return 'only longs are allowed';
  return config.directionMode === 'short_only' ? 'only shorts are allowed' : null;
};

const onlyBelow = (firstIntervalLeftOut: TimeInterval, reason: string) => ({ interval }: EntryFilterContext): string | null =>
  INTERVAL_MS[interval as TimeInterval] >= INTERVAL_MS[firstIntervalLeftOut] ? reason : null;

const cryptoOnly = ({ exchange }: EntryFilterContext): string | null =>
  exchange === 'INTERACTIVE_BROKERS' ? 'only crypto follows it' : null;

const withoutHigherTimeframe = ({ interval }: EntryFilterContext): EntryFilterVerdict => ({
  isAllowed: false,
  reason: `No data: no timeframe above ${interval}`,
});

const oneStepAbove = (check: typeof checkStochasticCondition) => async (context: EntryFilterContext): Promise<EntryFilterVerdict> => {
  const higherInterval = getOneStepAboveTimeframe(context.interval);
  if (!higherInterval) return withoutHigherTimeframe(context);
  const stochastic = await check(await context.sources.getHigherKlines(higherInterval), context.direction);
  return { ...verdictOf(stochastic), details: { k: formatFixed(stochastic.currentK, 1), higherInterval } };
};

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
    run: async ({ klines, direction }: EntryFilterContext): Promise<EntryFilterVerdict> => {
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
    run: async ({ klines, setupType }: EntryFilterContext): Promise<EntryFilterVerdict> => {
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
    run: async ({ klines, direction, setupType, config }: EntryFilterContext): Promise<EntryFilterVerdict> => {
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
    id: 'fvg',
    enableKey: 'useFvgFilter',
    displayName: 'Fair Value Gap',
    statsKey: 'skippedFvg',
    params: [{ key: 'fvgFilterProximityPercent', default: DEFAULT_FVG_PROXIMITY_PERCENT }],
    isProfileOnly: true,
    run: ({ klines, direction, config }) =>
      Promise.resolve(checkFvgCondition(klines, direction, config.fvgFilterProximityPercent ?? DEFAULT_FVG_PROXIMITY_PERCENT)),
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
    run: oneStepAbove(checkStochasticCondition),
  },
  {
    id: 'stochasticRecoveryHtf',
    enableKey: 'useStochasticRecoveryHtfFilter',
    displayName: 'HTF Stochastic Recovery',
    statsKey: 'skippedStochasticRecoveryHtf',
    params: [],
    run: oneStepAbove(checkStochasticRecoveryCondition),
  },
  {
    id: 'mtf',
    enableKey: 'useMtfFilter',
    displayName: 'MTF Trend',
    statsKey: 'skippedMtf',
    params: [],
    run: async (context: EntryFilterContext): Promise<EntryFilterVerdict> => {
      const higherInterval = getHigherTimeframe(context.interval);
      if (!higherInterval) return withoutHigherTimeframe(context);
      const higherKlines = await context.sources.getHigherKlines(higherInterval);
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
    notApplicableReason: (context) =>
      cryptoOnly(context)
      ?? (isBtcPair(context.symbol) ? `${context.symbol} is BTC itself` : null)
      ?? singleDirectionOnly(context),
    run: async ({ direction, symbol, sources }: EntryFilterContext): Promise<EntryFilterVerdict> => {
      const btcCorrelation = await checkBtcCorrelation(await sources.getBtcKlines(), direction, symbol);
      return { ...verdictOf(btcCorrelation), shownValue: btcCorrelation.btcTrend, results: { btcCorrelation } };
    },
  },
  {
    id: 'funding',
    enableKey: 'useFundingFilter',
    displayName: 'Funding Rate',
    statsKey: 'skippedFunding',
    params: [],
    notApplicableReason: (context: EntryFilterContext): string | null => {
      if (context.marketType !== 'FUTURES') return `${context.marketType} pays no funding`;
      if (!context.sources.getFundingRate) return 'backtests carry no funding history';
      return cryptoOnly(context);
    },
    run: async ({ direction, sources }: EntryFilterContext): Promise<EntryFilterVerdict> => {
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
    run: ({ config, results, direction }: EntryFilterContext): Promise<EntryFilterVerdict> => {
      const confluence = calculateConfluenceScore(results, { direction, minimumPercent: config.confluenceMinScore });
      return Promise.resolve({ ...verdictOf(confluence), shownValue: `${confluence.scorePercent}%` });
    },
  },
];

export const createFilterStatsInit = (): Record<string, number> =>
  Object.fromEntries(FILTER_REGISTRY.map(f => [f.statsKey, 0]));

export const buildFilterConfigFromDb = (
  dbConfig: Record<string, unknown>,
): Record<string, unknown> => {
  const config: Record<string, unknown> = {
    directionMode: dbConfig['directionMode'],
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

export const applyFilterDefaults = <Config extends object>(config: Config, defaults: object): Config => {
  const configured = new Map<string, unknown>(Object.entries(config));
  const shared = new Map<string, unknown>(Object.entries(defaults));
  const settings: FilterParam[] = FILTER_REGISTRY.flatMap(({ enableKey, params }) => [{ key: enableKey, default: false }, ...params]);
  const filled = settings.map(({ key, default: own }): [string, unknown] => [key, configured.get(key) ?? shared.get(key) ?? own]);
  return { ...config, ...Object.fromEntries(filled) };
};

export const applyFilterInputToUpdate = (
  input: Record<string, unknown>,
  updateData: Record<string, unknown>,
): void => {
  for (const f of FILTER_REGISTRY.filter(({ isProfileOnly }) => !isProfileOnly)) {
    if (input[f.enableKey] !== undefined) updateData[f.enableKey] = input[f.enableKey];
    for (const p of f.params) {
      if (input[p.key] !== undefined) updateData[p.key] = input[p.key];
    }
  }
};
